import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { createApp, createServer } from "../src/server.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/store.js";
import { computeSignature, validateSignature } from "../src/signature.js";
import { actionTwiml } from "../src/twiml.js";
import { createSms } from "../src/sms.js";
import { sanitizeHints, createLlm } from "../src/llm.js";

const NOW = new Date("2026-12-14T14:00:00Z");
let server, base, app;

function mkApp(env = {}, extra = {}) {
  const config = loadConfig({ DATA_FILE: "", ...env });
  return createApp({ config, store: new Store(""), now: () => NOW, log: () => {}, endDelay: 10, ...extra });
}

before(async () => {
  app = mkApp({ CONTRACTOR_PHONE: "+14075550100" });
  server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = "http://127.0.0.1:" + server.address().port;
});
after(() => { server.wss.clients.forEach((c) => c.terminate()); server.close(); });

test("POST /voice returns Conversation Relay TwiML with both languages", async () => {
  const r = await fetch(base + "/voice", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-Proto": "https" }, body: "From=%2B14075550134" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /xml/);
  const xml = await r.text();
  assert.match(xml, /<Connect action="https:\/\/127\.0\.0\.1:\d+\/voice\/action">/);
  assert.match(xml, /<ConversationRelay url="wss:\/\/127\.0\.0\.1:\d+\/relay"/);
  assert.match(xml, /<Language code="en-US"/);
  assert.match(xml, /<Language code="es-US"/);
  assert.match(xml, /interruptible="any"/);
});

test("multi language mode adds transcriptionLanguage=multi", async () => {
  const a = mkApp({ CR_LANGUAGE_MODE: "multi" });
  const s = createServer(a);
  await new Promise((r) => s.listen(0, r));
  const xml = await (await fetch("http://127.0.0.1:" + s.address().port + "/voice", { method: "POST", body: "" })).text();
  s.close();
  assert.match(xml, /transcriptionLanguage="multi"/);
});

test("Twilio signature validation: rejects forged requests, accepts signed ones", async () => {
  const a = mkApp({ TWILIO_AUTH_TOKEN: "test_token", PUBLIC_BASE_URL: "https://contesta.example.com" });
  const s = createServer(a);
  await new Promise((r) => s.listen(0, r));
  const url = "http://127.0.0.1:" + s.address().port + "/voice";
  const bad = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": "nope" }, body: "From=%2B1" });
  assert.equal(bad.status, 403);
  const sig = computeSignature("test_token", "https://contesta.example.com/voice", { From: "+1" });
  const good = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": sig }, body: "From=%2B1" });
  assert.equal(good.status, 200);
  s.close();
  // Known vector from Twilio's docs example algorithm (self-consistency check)
  assert.equal(validateSignature("t", computeSignature("t", "https://x/y", { b: "2", a: "1" }), "https://x/y", { a: "1", b: "2" }), true);
});

test("action callback: transfer, error apology, hangup", () => {
  assert.match(actionTwiml({ HandoffData: JSON.stringify({ mode: "transfer", to: "+14075550100" }) }), /<Dial>\+14075550100<\/Dial>/);
  assert.match(actionTwiml({ ErrorCode: "64101" }), /<Say language="es-US">/);
  assert.match(actionTwiml({}), /<Hangup \/>/);
});

function relayClient() {
  const ws = new WebSocket(base.replace("http", "ws") + "/relay");
  const msgs = [];
  const waiters = [];
  ws.on("message", (d) => { const m = JSON.parse(String(d)); msgs.push(m); waiters.splice(0).forEach((w) => w()); });
  const until = async (pred, ms = 3000) => {
    const start = Date.now();
    while (!pred(msgs)) {
      if (Date.now() - start > ms) throw new Error("timeout; got " + JSON.stringify(msgs.slice(-3)));
      await new Promise((r) => { waiters.push(r); setTimeout(r, 50); });
    }
  };
  return { ws, msgs, until, open: new Promise((r) => ws.on("open", r)), send: (o) => ws.send(JSON.stringify(o)) };
}

test("WebSocket relay: greeting, prompts, language switch, booking, SMS, end", async () => {
  const c = relayClient();
  await c.open;
  c.send({ type: "setup", sessionId: "VX1", callSid: "CA_test_1", from: "+14075550134", to: "+18005550101", direction: "inbound", customParameters: {} });
  await c.until((m) => m.filter((x) => x.type === "text" && x.last).length >= 2);
  assert.ok(c.msgs.some((m) => m.lang === "es-US" && /español/.test(m.token)));
  const turns = ["Hi, my toilet is clogged", "Maria Lopez", "Puede hablar en español?", "sí, este número", "1234 Oak Street", "mañana por la tarde", "sí", "no, gracias"];
  for (const t of turns) {
    const before = c.msgs.filter((x) => x.type === "text" && x.last).length;
    c.send({ type: "prompt", voicePrompt: t, lang: "en-US", last: true });
    await c.until((m) => m.filter((x) => x.type === "text" && x.last).length > before);
  }
  await c.until((m) => m.some((x) => x.type === "end"));
  const lang = c.msgs.find((m) => m.type === "language");
  assert.deepEqual(lang, { type: "language", ttsLanguage: "es-US", transcriptionLanguage: "es-US" });
  const booked = c.msgs.filter((m) => m.type === "text").map((m) => m.token).join("");
  assert.match(booked, /quedó agendado/);
  assert.equal(JSON.parse(c.msgs.find((m) => m.type === "end").handoffData).reason, "completed");
  const st = await (await fetch(base + "/api/state")).json();
  assert.equal(st.jobs[0].lang, "es");
  assert.equal(st.jobs[0].date, "2026-12-15");
  assert.ok(st.sms.some((s) => s.kind === "job" && s.status === "mock" && s.to === "+14075550100"));
  assert.ok(st.calls.some((x) => x.callSid === "CA_test_1" && x.languageSwitches === 1));
  c.ws.close();
});

test("WebSocket relay: partial prompts ignored, interrupt recorded, DTMF 0 hands off", async () => {
  const c = relayClient();
  await c.open;
  c.send({ type: "setup", callSid: "CA_test_2", from: "+14075550111", customParameters: {} });
  await c.until((m) => m.filter((x) => x.type === "text" && x.last).length >= 2);
  const n = c.msgs.length;
  c.send({ type: "prompt", voicePrompt: "my pipe", last: false });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(c.msgs.length, n);
  c.send({ type: "interrupt", utteranceUntilInterrupt: "Thanks for calling", durationUntilInterruptMs: 400 });
  c.send({ type: "dtmf", digit: "0" });
  await c.until((m) => m.some((x) => x.type === "end"));
  assert.equal(JSON.parse(c.msgs.find((m) => m.type === "end").handoffData).mode, "callback");
  const st = await (await fetch(base + "/api/state")).json();
  const call = st.calls.find((x) => x.callSid === "CA_test_2");
  assert.ok(call.transcript.some((m) => m.interrupted && m.heard === "Thanks for calling"));
  assert.ok(st.alerts.some((a) => a.kind === "handoff"));
  c.ws.close();
});

test("simulator API runs the same pipeline", async () => {
  const s = await (await fetch(base + "/api/sim/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
  assert.ok(s.sessionId);
  const r = await (await fetch(base + "/api/sim/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: s.sessionId, text: "Hola, huele a gas en la cocina" }) })).json();
  assert.equal(r.lang, "es");
  assert.ok(r.actions.some((a) => a.type === "emergency" && a.kind === "gas"));
  const bad = await fetch(base + "/api/sim/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad" });
  assert.equal(bad.status, 400);
  const miss = await fetch(base + "/api/sim/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: "nope", text: "hi" }) });
  assert.equal(miss.status, 404);
});

test("outbound demo call is disabled without credentials and key", async () => {
  const r = await fetch(base + "/api/call-me", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: "+14075550100" }) });
  assert.equal(r.status, 503);
});

test("static assets are served; path traversal is blocked", async () => {
  for (const p of ["/", "/app.js", "/app.css", "/local-backend.js", "/shared/engine.js", "/favicon.svg"]) {
    assert.equal((await fetch(base + p)).status, 200, p);
  }
  assert.equal((await fetch(base + "/../package.json")).status, 404);
  assert.equal((await fetch(base + "/shared/../src/config.js")).status, 404);
});

test("SMS goes live through Twilio REST when credentials exist", async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 201, json: async () => ({ sid: "SM123" }) }; };
  const cfg = loadConfig({ TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "tok", TWILIO_PHONE_NUMBER: "+18005550101" });
  const store = new Store("");
  const sms = createSms(cfg, store, fakeFetch);
  const rec = await sms.send("+14075550100", "hello");
  assert.equal(rec.status, "sent");
  assert.equal(rec.sid, "SM123");
  assert.match(calls[0].url, /Accounts\/AC123\/Messages\.json$/);
  assert.equal(calls[0].opts.headers.Authorization, "Basic " + btoa("AC123:tok"));
  assert.equal(new URLSearchParams(calls[0].opts.body).get("From"), "+18005550101");
  const mock = await createSms(loadConfig({}), store).send("+1", "x");
  assert.equal(mock.status, "mock");
});

test("LLM hints are validated and never required", async () => {
  assert.deepEqual(sanitizeHints({ lang: "es", phone: "407", name: "Ana", window: "noon", wants_human: "yes" }), { lang: "es", name: "Ana" });
  const off = createLlm(loadConfig({}));
  assert.equal(off.enabled, false);
  assert.equal(await off.extract({ transcript: [], slots: {}, stage: "issue" }, "hi", "2026-12-14"), null);
  const fake = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"name":"Ana Ruiz","jobType":"plumbing","phone":null}' }] } }] }) });
  const on = createLlm(loadConfig({ GEMINI_API_KEY: "k" }), fake);
  const h = await on.extract({ transcript: [], slots: {}, stage: "name" }, "soy Ana Ruiz", "2026-12-14");
  assert.equal(h.name, "Ana Ruiz");
  assert.equal(h.jobType, "plumbing");
  const slow = createLlm(loadConfig({ GROQ_API_KEY: "k", LLM_TIMEOUT_MS: "50" }), (u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("aborted")))));
  assert.equal(await slow.extract({ transcript: [], slots: {}, stage: "issue" }, "hi", "2026-12-14"), null);
});
