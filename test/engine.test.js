import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession, handleTurn, greeting, smsForJob } from "../shared/engine.js";
import { detectLanguage, extractPhone, extractTime, extractAddress, extractName, extractEmergency } from "../shared/extract.js";
import { nextAvailable, isAvailable } from "../shared/scheduler.js";

// Monday Dec 14 2026, 9:00 AM Eastern
const NOW = new Date("2026-12-14T14:00:00Z");
const CFG = { timeZone: "America/New_York", crews: 1 };

function call(lines, { from = "+14075550134", jobs = [] } = {}) {
  const st = createSession({ from, now: NOW });
  greeting(st);
  const out = [];
  for (const l of lines) {
    const r = handleTurn(st, l, { now: NOW, jobs, config: CFG, idgen: () => "CT-1234" });
    out.push(r);
    const b = r.actions.find((a) => a.type === "book");
    if (b) jobs.push(b.job);
  }
  return { st, out, jobs };
}

test("English booking end to end, using caller ID for the callback number", () => {
  const { st, out, jobs } = call(["Hi, my kitchen sink is leaking", "Maria Lopez", "yes, this number", "1234 Oak Street, Kissimmee", "tomorrow afternoon", "yes", "no that's all"]);
  assert.equal(jobs.length, 1);
  assert.deepEqual({ name: jobs[0].name, phone: jobs[0].phone, date: jobs[0].date, window: jobs[0].window, type: jobs[0].jobType },
    { name: "Maria Lopez", phone: "+14075550134", date: "2026-12-15", window: "afternoon", type: "plumbing" });
  assert.match(out[5].reply, /confirmation code is C T 1 2 3 4/);
  assert.ok(out[6].actions.some((a) => a.type === "end"));
  assert.equal(st.lang, "en");
});

test("Spanish emergency: safety guidance, alert action, on-call booking", () => {
  const { st, out, jobs } = call(["Hola, se rompió una tubería y se está inundando la cocina", "Me llamo José Ramírez", "sí, este número", "Calle Palma 220, St. Cloud", "sí"]);
  assert.equal(st.lang, "es");
  assert.ok(out[0].actions.some((a) => a.type === "emergency" && a.kind === "water"));
  assert.ok(out[0].actions.some((a) => a.type === "language_switch" && a.to === "es"));
  assert.match(out[0].reply, /llave de paso/);
  assert.equal(jobs[0].emergency, true);
  assert.equal(jobs[0].window, "asap");
  assert.match(out[4].reply, /técnico de guardia/);
});

test("gas smell gets the leave-the-building guidance", () => {
  const { out } = call(["I smell gas in my kitchen"]);
  assert.match(out[0].reply, /leave the building/);
  assert.ok(out[0].actions.some((a) => a.type === "emergency" && a.kind === "gas"));
});

test("caller switches from English to Spanish mid-call and back", () => {
  const { st, out } = call(["My AC stopped working", "Carlos", "¿Podemos hablar en español?", "407 555 0199", "2100 Pine Lane", "In English please"], { from: "" });
  assert.equal(out[2].lang, "es");
  assert.match(out[2].reply, /seguimos en español/);
  assert.match(out[3].reply, /dirección/);
  assert.equal(out[5].lang, "en");
  assert.equal(st.languageSwitches, 2);
});

test("busy window: offers the next opening, caller declines and picks another day", () => {
  const jobs = [{ date: "2026-12-15", window: "morning", status: "booked" }];
  const { out } = call(["I need my lawn mowed", "Ann Smith", "four oh seven five five five zero one two three", "55 Main St", "tomorrow morning", "no", "Wednesday afternoon", "yes"], { jobs });
  assert.match(out[4].reply, /isn.t available.*next opening is tomorrow, Tuesday December 15, in the afternoon/);
  assert.match(out[5].reply, /What day and time/);
  const booked = out[7].actions.find((a) => a.type === "book").job;
  assert.equal(booked.date, "2026-12-16");
  assert.equal(booked.phone, "+14075550123");
});

test("correction during confirmation updates the booking", () => {
  const { out, jobs } = call(["The breaker keeps tripping", "Dana Price", "407 555 0177", "88 Lake Drive", "Thursday morning", "Actually it's 90 Lake Drive", "yes"]);
  assert.match(out[5].reply, /90 Lake Drive/);
  assert.equal(jobs[0].address, "90 Lake Drive");
  assert.equal(jobs[0].date, "2026-12-17");
});

test("asking for a person hands off and ends the session", () => {
  const { out } = call(["Can I talk to a real person?"]);
  assert.ok(out[0].actions.some((a) => a.type === "handoff"));
  assert.ok(out[0].actions.some((a) => a.type === "end"));
});

test("FAQ answers keep the call moving", () => {
  const { out } = call(["Are you a robot?"]);
  assert.match(out[0].reply, /AI receptionist/);
});

test("extractors", () => {
  assert.equal(extractPhone("it's 407-555-0134"), "+14075550134");
  assert.equal(extractPhone("cuatro cero siete cinco cinco cinco cero uno dos tres"), "+14075550123");
  assert.equal(extractPhone("1 (321) 555 0188"), "+13215550188");
  assert.equal(extractAddress("I'm at 1234 Oak Street, Kissimmee"), "1234 Oak Street, Kissimmee");
  assert.equal(extractName("my name is maria lopez"), "Maria Lopez");
  assert.equal(extractName("I'm calling about my AC"), null);
  assert.equal(extractName("I'm having a leak"), null);
  const t1 = extractTime("mañana por la tarde", NOW, "America/New_York");
  assert.deepEqual({ d: t1.date, w: t1.window }, { d: "2026-12-15", w: "afternoon" });
  const t2 = extractTime("el viernes por la mañana", NOW, "America/New_York");
  assert.deepEqual({ d: t2.date, w: t2.window }, { d: "2026-12-18", w: "morning" });
  assert.equal(extractTime("at 3 pm today", NOW, "America/New_York").window, "afternoon");
  assert.equal(extractEmergency("my AC is out").emergency, false);
  assert.equal(extractEmergency("no AC and we have a newborn").emergency, true);
  assert.equal(detectLanguage("Sí, mañana por la tarde", "en"), "es");
  assert.equal(detectLanguage("Carlos", "es"), "es");
  assert.equal(detectLanguage("My name is José", "en"), "en");
});

test("scheduler: Sundays closed, past windows skipped, capacity respected", () => {
  assert.equal(isAvailable([], { date: "2026-12-20", window: "morning" }, NOW, CFG), false); // Sunday
  const late = new Date("2026-12-14T23:30:00Z"); // 6:30 PM ET
  assert.deepEqual(nextAvailable([], late, CFG), { date: "2026-12-15", window: "morning" });
  const full = [{ date: "2026-12-14", window: "morning" }, { date: "2026-12-14", window: "afternoon" }];
  assert.deepEqual(nextAvailable(full, NOW, CFG), { date: "2026-12-14", window: "evening" });
});

test("contractor SMS summary is concise and complete", () => {
  const { jobs } = call(["Hi, my kitchen sink is leaking", "Maria Lopez", "yes", "1234 Oak Street", "tomorrow afternoon", "yes"]);
  const body = smsForJob(jobs[0]);
  assert.match(body, /New job CT-1234/);
  assert.match(body, /\(407\) 555-0134/);
  assert.ok(body.length < 400);
});
