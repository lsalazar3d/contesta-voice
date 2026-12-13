// Contesta HTTP + WebSocket server.
//   POST /voice          inbound call webhook -> TwiML <Connect><ConversationRelay>
//   POST /voice/action   after the relay ends -> transfer / hang up
//   WS   /relay          Conversation Relay WebSocket
//   GET  /api/state      dashboard data
//   POST /api/sim/start  browser call simulator (same pipeline as phone calls)
//   POST /api/sim/turn
//   POST /api/call-me    optional outbound demo call (needs DEMO_CALL_KEY)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { loadConfig, twilioLive } from "./config.js";
import { Store } from "./store.js";
import { createSms } from "./sms.js";
import { createLlm } from "./llm.js";
import { relayTwiml, actionTwiml } from "./twiml.js";
import { validateSignature } from "./signature.js";
import { RelaySession } from "./relay.js";
import { processTurn } from "./pipeline.js";
import { createSession, greeting } from "../shared/engine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon" };

export function createApp(overrides = {}) {
  const config = overrides.config || loadConfig();
  const store = overrides.store || new Store(config.dataFile);
  const app = {
    config, store,
    sms: overrides.sms || createSms(config, store, overrides.fetch),
    llm: overrides.llm || createLlm(config, overrides.fetch),
    now: overrides.now || (() => new Date()),
    log: overrides.log || ((...a) => console.log(new Date().toISOString(), ...a)),
    endDelay: overrides.endDelay,
    fetch: overrides.fetch || globalThis.fetch,
    sims: new Map(),
    lastOutbound: 0,
  };
  return app;
}

function baseUrl(app, req) {
  if (app.config.publicBaseUrl) return app.config.publicBaseUrl;
  const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
  return proto + "://" + req.headers.host;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 100_000) throw new Error("body too large");
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  const type = req.headers["content-type"] || "";
  if (type.includes("application/json")) return raw ? JSON.parse(raw) : {};
  return Object.fromEntries(new URLSearchParams(raw));
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function checkTwilio(app, req, body) {
  if (!app.config.twilio.authToken || !app.config.twilio.validateSignature) return true;
  const url = baseUrl(app, req) + req.url;
  return validateSignature(app.config.twilio.authToken, req.headers["x-twilio-signature"], url, body);
}

function serveStatic(res, urlPath) {
  let rel = urlPath === "/" ? "/public/index.html" : urlPath.startsWith("/shared/") ? urlPath : "/public" + urlPath;
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(path.join(ROOT, "public")) && !file.startsWith(path.join(ROOT, "shared"))) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  res.end(fs.readFileSync(file));
  return true;
}

function publicState(app) {
  const d = app.store.snapshot();
  return {
    mode: {
      server: true,
      twilio: twilioLive(app.config),
      sms: app.sms.live ? "live" : "mock",
      llm: app.llm.provider,
      languageMode: app.config.relay.languageMode,
      outboundDemo: Boolean(app.config.demo.callKey && twilioLive(app.config)),
    },
    business: { name: app.config.business.businessName, timeZone: app.config.business.timeZone, crews: app.config.business.crews },
    phoneNumber: app.config.twilio.phoneNumber || null,
    jobs: d.jobs.slice(-100).reverse(),
    calls: d.calls.slice(-30).reverse(),
    alerts: d.alerts.slice(-30).reverse(),
    sms: d.sms.slice(-50).reverse(),
  };
}

export function createServer(app) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    try {
      if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { ok: true });
      if (req.method === "POST" && url.pathname === "/voice") {
        const body = await readBody(req);
        if (!checkTwilio(app, req, body)) return send(res, 403, "invalid signature", "text/plain");
        const base = baseUrl(app, req);
        const wsUrl = base.replace(/^http/, "ws") + "/relay";
        const xml = relayTwiml({ wsUrl, actionUrl: base + "/voice/action", relay: app.config.relay, params: { business: app.config.business.businessName } });
        return send(res, 200, xml, "text/xml");
      }
      if (req.method === "POST" && url.pathname === "/voice/action") {
        const body = await readBody(req);
        if (!checkTwilio(app, req, body)) return send(res, 403, "invalid signature", "text/plain");
        return send(res, 200, actionTwiml(body), "text/xml");
      }
      if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, publicState(app));
      if (req.method === "POST" && url.pathname === "/api/sim/start") {
        const body = await readBody(req);
        const state = createSession({ channel: "web", lang: body.lang === "es" ? "es" : "en", now: app.now(), from: "" });
        app.sims.set(state.id, { state, at: Date.now() });
        for (const [k, v] of app.sims) if (Date.now() - v.at > 3600_000) app.sims.delete(k);
        const g = greeting(state, app.config.business);
        app.store.upsertCall(state);
        return send(res, 200, { sessionId: state.id, greeting: g });
      }
      if (req.method === "POST" && url.pathname === "/api/sim/turn") {
        const body = await readBody(req);
        const sim = app.sims.get(body.sessionId);
        if (!sim) return send(res, 404, { error: "unknown session" });
        if (sim.state.ended) return send(res, 409, { error: "call ended" });
        sim.at = Date.now();
        const text = String(body.text || "").slice(0, 500);
        const r = await processTurn(app, sim.state, text, { langHint: null });
        return send(res, 200, { reply: r.reply, lang: r.lang, actions: r.actions.map((a) => ({ type: a.type, kind: a.kind, to: a.to, code: a.job?.code })), stage: r.state.stage, slots: r.state.slots, ended: r.state.ended, llm: r.llm });
      }
      if (req.method === "POST" && url.pathname === "/api/call-me") {
        const body = await readBody(req);
        if (!app.config.demo.callKey || !twilioLive(app.config)) return send(res, 503, { error: "outbound demo not configured" });
        if (body.key !== app.config.demo.callKey) return send(res, 403, { error: "bad key" });
        if (!/^\+1\d{10}$/.test(body.to || "")) return send(res, 400, { error: "use +1XXXXXXXXXX" });
        if (Date.now() - app.lastOutbound < 60_000) return send(res, 429, { error: "one demo call per minute" });
        app.lastOutbound = Date.now();
        const t = app.config.twilio;
        const r = await app.fetch("https://api.twilio.com/2010-04-01/Accounts/" + t.accountSid + "/Calls.json", {
          method: "POST",
          headers: { Authorization: "Basic " + btoa(t.accountSid + ":" + t.authToken), "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ To: body.to, From: t.phoneNumber, Url: baseUrl(app, req) + "/voice" }).toString(),
        });
        const j = await r.json().catch(() => ({}));
        return send(res, r.ok ? 200 : 502, r.ok ? { ok: true, sid: j.sid } : { error: j.message || "twilio error" });
      }
      if (req.method === "POST" && url.pathname === "/api/reset") {
        if (!app.config.demo.allowReset) return send(res, 403, { error: "reset disabled" });
        app.store.reset();
        return send(res, 200, { ok: true });
      }
      if (req.method === "GET" && serveStatic(res, url.pathname)) return;
      send(res, 404, { error: "not found" });
    } catch (e) {
      if (e instanceof SyntaxError || e.message === "body too large") return send(res, 400, { error: "bad request" });
      app.log("http error", e);
      send(res, 500, { error: "server error" });
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname !== "/relay") return socket.destroy();
    if (app.config.twilio.authToken && app.config.twilio.validateSignature && process.env.VALIDATE_WS_SIGNATURE === "true") {
      const wsBase = baseUrl(app, req).replace(/^http/, "ws");
      if (!validateSignature(app.config.twilio.authToken, req.headers["x-twilio-signature"], wsBase + req.url, {})) return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = new RelaySession(app, (data) => ws.readyState === 1 && ws.send(data));
      ws.on("message", (data) => session.onMessage(data).catch((e) => app.log("relay message error", e)));
      ws.on("close", () => session.onClose());
    });
  });
  server.wss = wss;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createApp();
  const server = createServer(app);
  server.listen(app.config.port, () => {
    app.log("Contesta listening on :" + app.config.port, "| twilio:", twilioLive(app.config) ? "live" : "demo (SMS mocked)", "| llm:", app.llm.provider);
  });
}
