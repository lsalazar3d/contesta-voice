// Browser-only backend used by the static demo (no server): the same engine runs
// in the page, and jobs / alerts / SMS are kept in localStorage. SMS are simulated.
import { createSession, greeting, handleTurn, smsForJob, smsForEmergency, DEFAULT_CONFIG } from "/shared/engine.js";

const KEY = "contesta-demo-v1";
const empty = () => ({ jobs: [], calls: [], alerts: [], sms: [] });

export class LocalBackend {
  constructor() {
    this.sims = new Map();
    try { this.data = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { this.data = empty(); }
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch {} }
  async state() {
    const d = this.data;
    return {
      mode: { server: false, twilio: false, sms: "simulated", llm: "none", languageMode: "browser" },
      business: { name: DEFAULT_CONFIG.businessName, timeZone: DEFAULT_CONFIG.timeZone, crews: DEFAULT_CONFIG.crews },
      phoneNumber: null,
      jobs: d.jobs.slice(-100).reverse(), calls: d.calls.slice(-30).reverse(), alerts: d.alerts.slice(-30).reverse(), sms: d.sms.slice(-50).reverse(),
    };
  }
  upsertCall(s) {
    const rec = { id: s.id, channel: "web", lang: s.lang, startedLang: s.startedLang, languageSwitches: s.languageSwitches, stage: s.stage, emergency: s.emergency, code: s.code, handoff: s.handoff, transcript: s.transcript, createdAt: s.createdAt };
    const i = this.data.calls.findIndex((c) => c.id === s.id);
    if (i >= 0) this.data.calls[i] = rec; else this.data.calls.push(rec);
    this.data.calls = this.data.calls.slice(-60);
    this.save();
  }
  addSms(body, kind) {
    this.data.sms.push({ id: "sms_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), to: "contractor (demo)", body, at: new Date().toISOString(), status: "simulated", kind });
  }
  async simStart(lang = "en") {
    const state = createSession({ channel: "web", lang });
    this.sims.set(state.id, state);
    const g = greeting(state, DEFAULT_CONFIG);
    this.upsertCall(state);
    return { sessionId: state.id, greeting: g };
  }
  async simTurn(sessionId, text) {
    const state = this.sims.get(sessionId);
    if (!state) throw new Error("unknown session");
    const now = new Date();
    const r = handleTurn(state, text, { now, jobs: this.data.jobs, config: DEFAULT_CONFIG });
    for (const a of r.actions) {
      if (a.type === "emergency") {
        this.data.alerts.push({ id: "alert_" + now.getTime(), at: now.toISOString(), callId: state.id, kind: a.kind, text: a.text, lang: state.lang });
        this.addSms(smsForEmergency(state, a.kind, a.text), "emergency");
      } else if (a.type === "book") {
        this.data.jobs.push(a.job);
        this.addSms(smsForJob(a.job), "job");
      } else if (a.type === "handoff") {
        this.data.alerts.push({ id: "alert_" + now.getTime() + "h", at: now.toISOString(), callId: state.id, kind: "handoff", text: a.text, lang: state.lang });
        this.addSms("Callback requested via Contesta (web demo): \"" + a.text + "\"", "handoff");
      } else if (a.type === "note") {
        const j = this.data.jobs.find((x) => x.id === a.jobId);
        if (j) (j.notes ||= []).push(a.text);
      }
    }
    this.upsertCall(state);
    return { reply: r.reply, lang: r.lang, actions: r.actions.map((a) => ({ type: a.type, kind: a.kind, code: a.job?.code })), stage: state.stage, slots: state.slots, ended: state.ended };
  }
  async reset() { this.data = empty(); this.save(); }
}

export class ServerBackend {
  async state() { const r = await fetch("/api/state"); if (!r.ok) throw new Error("state"); return r.json(); }
  async post(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "request failed");
    return j;
  }
  simStart(lang) { return this.post("/api/sim/start", { lang }); }
  simTurn(sessionId, text) { return this.post("/api/sim/turn", { sessionId, text }); }
  reset() { return this.post("/api/reset", {}); }
}
