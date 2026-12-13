// Contesta call engine: a small, deterministic state machine that turns caller
// utterances (from Twilio Conversation Relay, or the browser simulator) into
// replies and actions (language switch, emergency alert, booking, handoff, end).
// Pure and synchronous so it runs identically on the server and in the browser.
import { t, PHRASES } from "./i18n.js";
import { isAvailable, nextAvailable, describeSlot, localParts, addDays, windowById, WINDOWS } from "./scheduler.js";
import {
  detectLanguage, explicitLanguageRequest, extractEmergency, extractJob, extractName, extractPhone, usesCallerId,
  extractAddress, extractTime, yesNo, wantsHuman, isGoodbye, faqTopic,
} from "./extract.js";

export const DEFAULT_CONFIG = {
  businessName: "Sunshine State Plumbing and Air",
  timeZone: "America/New_York",
  crews: 1,
  openDays: [1, 2, 3, 4, 5, 6],
  hours: { en: "Monday through Saturday, 8 AM to 7 PM", es: "de lunes a sábado, de 8 de la mañana a 7 de la noche" },
  handoffNumber: "",
};

export function createSession({ id, callSid = "", from = "", channel = "phone", lang = "en", now = new Date() } = {}) {
  return {
    id: id || callSid || "sim-" + Math.random().toString(36).slice(2, 10),
    callSid, from, channel, lang, startedLang: lang,
    stage: "issue",
    slots: { jobType: null, issue: null, name: null, phone: null, address: null, date: null, window: null },
    emergency: null, proposed: null, requested: null,
    transcript: [], notes: [], languageSwitches: 0,
    bookedJobId: null, code: null, ended: false, handoff: false,
    createdAt: now.toISOString(),
  };
}

export function greeting(state, config = DEFAULT_CONFIG) {
  const biz = config.businessName;
  const main = t(state.lang, "greet", { biz });
  const alt = t(state.lang, "greetAlt");
  state.transcript.push({ role: "agent", text: main + " " + alt, lang: state.lang, at: new Date().toISOString() });
  return [
    { text: main, lang: state.lang },
    { text: alt, lang: state.lang === "es" ? "en" : "es" },
  ];
}

export function spokenPhone(e164) {
  if (!e164) return "";
  const d = e164.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (d.length !== 10) return e164;
  const sp = (s) => s.split("").join(" ");
  return sp(d.slice(0, 3)) + ", " + sp(d.slice(3, 6)) + ", " + sp(d.slice(6));
}

export function displayPhone(e164) {
  const d = String(e164 || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6) : String(e164 || "");
}

export function spokenCode(code) {
  return String(code).replace(/[^A-Za-z0-9]/g, "").split("").join(" ");
}

function defaultCode() {
  return "CT-" + String(Math.floor(1000 + Math.random() * 9000));
}

function validPhone(p) {
  return typeof p === "string" && /^\+1\d{10}$/.test(p);
}

// Handle one caller utterance. ctx: { now, jobs, config, hints, idgen }
// hints (optional, from an LLM): { lang, name, phone, address, jobType, issue, emergency, date, window, yes_no, wants_human }
export function handleTurn(state, text, ctx = {}) {
  const now = ctx.now || new Date();
  const jobs = ctx.jobs || [];
  const config = { ...DEFAULT_CONFIG, ...(ctx.config || {}) };
  const hints = ctx.hints || {};
  const actions = [];
  const parts = [];
  const s = state.slots;
  const utter = String(text || "").trim();
  const before = JSON.stringify(s);

  // 1. Language: follow the caller, including mid-call switches.
  const prevLang = state.lang;
  const conservative = ["name", "phone", "address"].includes(state.stage);
  const nextLang = detectLanguage(utter, state.lang, hints.lang, conservative);
  if (nextLang !== prevLang) {
    state.lang = nextLang;
    state.languageSwitches++;
    actions.push({ type: "language_switch", from: prevLang, to: nextLang });
    if (explicitLanguageRequest(utter)) parts.push(t(nextLang, "switchedTo"));
  }
  const L = state.lang;
  state.transcript.push({ role: "caller", text: utter, lang: L, at: now.toISOString() });

  const finish = () => {
    const reply = parts.join(" ").replace(/\s+/g, " ").trim();
    state.transcript.push({ role: "agent", text: reply, lang: state.lang, at: now.toISOString() });
    return { reply, lang: state.lang, actions, state };
  };

  if (!utter) {
    parts.push(t(L, "notUnderstood"));
    parts.push(askFor(state, config, now));
    return finish();
  }

  // 2. After booking: wrap up, or record extra notes.
  if (state.stage === "done") {
    if (wantsHuman(utter) || hints.wants_human) return doHandoff(state, config, actions, parts, finish, utter);
    const topic = faqTopic(utter);
    if (topic) {
      parts.push(faqAnswer(L, topic, config));
      return finish();
    }
    if (isGoodbye(utter) || yesNo(utter) === "no") {
      parts.push(t(L, "goodbye", { biz: config.businessName }));
      state.ended = true;
      actions.push({ type: "end", reason: "completed" });
      return finish();
    }
    state.notes.push(utter);
    actions.push({ type: "note", jobId: state.bookedJobId, text: utter });
    parts.push(L === "es" ? "Anotado. Le agregué esa nota a su cita. ¿Algo más?" : "Got it. I've added that note to your booking. Anything else?");
    return finish();
  }

  // 3. Human handoff on request, any time.
  if (wantsHuman(utter) || hints.wants_human) return doHandoff(state, config, actions, parts, finish, utter);

  // 4. Emergencies are detected by rules first; safety guidance is fixed text.
  const em = extractEmergency(utter) || (hints.emergency ? { kind: "general", job: hints.jobType || null, emergency: true } : null);
  if (em) {
    if (em.job && (!s.jobType || s.jobType === "general")) s.jobType = em.job;
    if (em.emergency && !state.emergency) {
      state.emergency = { kind: em.kind, at: now.toISOString() };
      s.date = localParts(now, config.timeZone).date;
      s.window = "asap";
      state.proposed = null;
      actions.push({ type: "emergency", kind: em.kind, text: utter });
      parts.push(t(L, "emergencyAck"));
      if (em.kind !== "general") parts.push(t(L, "safety_" + em.kind));
    }
  }

  // 5. Fill slots from what the caller said (rules first, LLM hints fill gaps).
  const job = extractJob(utter) || hints.jobType || null;
  if (job && (!s.jobType || s.jobType === "general" || state.stage === "issue" || state.stage === "fix")) s.jobType = job;
  if (!s.issue && (job || em || (state.stage === "issue" && utter.split(/\s+/).length >= 3))) {
    s.issue = hints.issue || utter;
    if (!s.jobType) s.jobType = "general";
  }
  const name = extractName(utter, state.stage === "name") || (state.stage === "name" ? hints.name : null);
  if (name) s.name = name;
  else if (hints.name && !s.name) s.name = hints.name;
  let phone = extractPhone(utter);
  if (!phone && validPhone(hints.phone)) phone = hints.phone;
  if (!phone && state.stage === "phone" && state.from && validPhone(state.from) && usesCallerId(utter)) phone = state.from;
  if (phone) s.phone = phone;
  const addr = extractAddress(utter, state.stage === "address") || (hints.address && (state.stage === "address" || !s.address) ? hints.address : null);
  if (addr) s.address = addr;

  // 6. Scheduling with conflict checks (not needed for emergencies: on-call dispatch).
  if (!state.emergency) {
    let tm = extractTime(utter, now, config.timeZone);
    if (!tm && (hints.date || hints.window)) tm = { date: hints.date || undefined, window: hints.window || undefined };
    if (state.stage === "offer" && state.proposed && !(tm && (tm.date || tm.window))) {
      const yn = yesNo(utter) || hints.yes_no || null;
      if (yn === "yes" || (tm && tm.firstAvailable)) {
        s.date = state.proposed.date; s.window = state.proposed.window; state.proposed = null;
      } else if (yn === "no") {
        state.proposed = null; state.stage = "time";
        parts.push(t(L, "askOtherTime"));
        return finish();
      }
    } else if (tm) {
      scheduleRequest(state, tm, jobs, now, config);
    }
  }

  // 7. Confirmation.
  if (state.stage === "confirm") {
    const changed = JSON.stringify(s) !== before;
    const yn = changed ? null : (yesNo(utter) || hints.yes_no || null);
    if (yn === "yes") return book(state, config, jobs, now, ctx, actions, parts, finish);
    if (yn === "no") {
      state.stage = "fix";
      parts.push(t(L, "askFix"));
      return finish();
    }
  }

  // 8. Quick answers to common questions, then keep the call moving.
  const topic = faqTopic(utter);
  if (topic) parts.push(faqAnswer(L, topic, config));

  const changed = JSON.stringify(s) !== before || actions.length > 0 || topic;
  if (!changed && state.stage !== "offer" && state.stage !== "issue") parts.push(t(L, "notUnderstood"));
  parts.push(askFor(state, config, now));
  return finish();
}

function scheduleRequest(state, tm, jobs, now, config) {
  const s = state.slots;
  let slot = null;
  if (tm.firstAvailable || tm.asap) {
    slot = nextAvailable(jobs, now, config);
    if (slot) { s.date = slot.date; s.window = slot.window; state.proposed = null; state.stage = "time"; }
    return;
  }
  const date = tm.date || null;
  const win = tm.window || (date ? null : s.window && s.window !== "asap" ? s.window : null);
  if (date && win) {
    slot = { date, window: win };
    if (isAvailable(jobs, slot, now, config)) { s.date = date; s.window = win; state.proposed = null; state.stage = "time"; return; }
    state.requested = slot;
    state.proposed = nextAvailable(jobs, now, config, slot);
    s.date = null; s.window = null; state.stage = "offer";
    return;
  }
  if (date) {
    const first = nextAvailable(jobs, now, config, { date, window: "morning" });
    if (first && first.date === date) { s.date = first.date; s.window = first.window; state.proposed = null; state.stage = "time"; return; }
    state.requested = { date, window: null };
    state.proposed = first; s.date = null; s.window = null; state.stage = "offer";
    return;
  }
  if (win) {
    const lp = localParts(now, config.timeZone);
    let d = lp.date;
    for (let i = 0; i < 21; i++) {
      if (isAvailable(jobs, { date: d, window: win }, now, config)) { s.date = d; s.window = win; state.proposed = null; state.stage = "time"; return; }
      d = addDays(d, 1);
    }
  }
}

function slotPhrase(slot, lang, now, config) {
  if (slot && !slot.window) {
    const d = describeSlot({ date: slot.date, window: "morning" }, lang, now, config, PHRASES[lang]);
    return d.split(",").slice(0, -1).join(",");
  }
  return describeSlot(slot, lang, now, config, PHRASES[lang]);
}

function capitalize(x) {
  return x ? x[0].toUpperCase() + x.slice(1) : x;
}

function askFor(state, config, now) {
  const s = state.slots, L = state.lang;
  if (state.stage === "offer" && state.proposed) {
    const requested = capitalize(slotPhrase(state.requested, L, now, config));
    return state.requested ? t(L, "offerSlot", { requested, slot: slotPhrase(state.proposed, L, now, config) })
      : t(L, "offerSlotPlain", { slot: slotPhrase(state.proposed, L, now, config) });
  }
  if (!s.jobType && !s.issue) { state.stage = "issue"; return t(L, "askIssue"); }
  if (!s.name) { state.stage = "name"; return t(L, "askName"); }
  if (!s.phone) {
    state.stage = "phone";
    return t(L, validPhone(state.from) ? "askPhone" : "askPhoneNoCaller", { name: s.name.split(" ")[0] });
  }
  if (!s.address) { state.stage = "address"; return t(L, "askAddress"); }
  if (!state.emergency && (!s.date || !s.window)) { state.stage = "time"; return t(L, "askTime"); }
  state.stage = "confirm";
  const vars = {
    job: PHRASES[L].jobs[s.jobType || "general"], address: s.address, name: s.name,
    phone: spokenPhone(s.phone), slot: slotPhrase({ date: s.date, window: s.window }, L, now, config),
  };
  return t(L, state.emergency ? "confirmEmergency" : "confirm", vars);
}

function faqAnswer(L, topic, config) {
  if (topic === "hours") return t(L, "faq_hours", { hours: config.hours[L] || config.hours.en });
  if (topic === "robot") return t(L, "faq_robot", { biz: config.businessName });
  return t(L, "faq_" + topic);
}

function doHandoff(state, config, actions, parts, finish, utter) {
  const L = state.lang;
  state.handoff = true;
  state.stage = "handoff";
  const phone = state.slots.phone || state.from || "";
  if (config.handoffNumber) {
    parts.push(t(L, "handoffTransfer"));
    actions.push({ type: "handoff", mode: "transfer", to: config.handoffNumber, text: utter });
  } else {
    parts.push(t(L, "handoffMessage", { phone: spokenPhone(phone) || (L === "es" ? "su número" : "your number") }));
    actions.push({ type: "handoff", mode: "callback", text: utter });
  }
  state.ended = true;
  actions.push({ type: "end", reason: "handoff" });
  return finish();
}

function book(state, config, jobs, now, ctx, actions, parts, finish) {
  const s = state.slots, L = state.lang;
  if (!state.emergency && !isAvailable(jobs, { date: s.date, window: s.window }, now, config)) {
    state.requested = { date: s.date, window: s.window };
    state.proposed = nextAvailable(jobs, now, config, state.requested);
    s.date = null; s.window = null; state.stage = "offer";
    parts.push(askFor(state, config, now));
    return finish();
  }
  const code = (ctx.idgen || defaultCode)();
  const job = {
    id: "job_" + code.replace(/\W/g, "") + "_" + now.getTime().toString(36),
    code, status: "booked", createdAt: now.toISOString(),
    callId: state.id, callSid: state.callSid, channel: state.channel, lang: L,
    name: s.name, phone: s.phone, address: s.address, jobType: s.jobType || "general", issue: s.issue || "",
    date: s.date, window: s.window, emergency: !!state.emergency, emergencyKind: state.emergency?.kind || null,
  };
  state.bookedJobId = job.id;
  state.code = code;
  state.stage = "done";
  actions.push({ type: "book", job });
  parts.push(t(L, state.emergency ? "bookedEmergency" : "booked", { code: spokenCode(code), phone: spokenPhone(s.phone) }));
  return finish();
}

// Short text for the contractor's SMS.
export function smsForJob(job, config = DEFAULT_CONFIG) {
  const when = job.emergency ? "ASAP (emergency)" : job.date + " " + job.window + " (" + (windowById(job.window) ? windowById(job.window).start + "-" + windowById(job.window).end + "h" : "") + ")";
  return [
    (job.emergency ? "EMERGENCY " : "New job ") + job.code + " via Contesta",
    "Type: " + job.jobType + (job.emergencyKind ? " / " + job.emergencyKind : ""),
    "Caller: " + job.name + " " + displayPhone(job.phone),
    "Address: " + job.address,
    "When: " + when,
    "Issue: " + String(job.issue).slice(0, 120),
    "Language: " + (job.lang === "es" ? "Spanish" : "English"),
  ].join("\n");
}

export function smsForEmergency(state, kind, text) {
  return "EMERGENCY ALERT (" + kind + ") from " + (displayPhone(state.from) || "web caller") + ": \"" + String(text).slice(0, 120) + "\". Contesta is collecting details now.";
}

export { WINDOWS };
