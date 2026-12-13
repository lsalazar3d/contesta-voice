// Tiny JSON-file store (no native dependencies, works on any free host).
// Writes are atomic (temp file + rename). Data: jobs, calls, alerts, sms.
import fs from "node:fs";
import path from "node:path";

const EMPTY = () => ({ jobs: [], calls: [], alerts: [], sms: [] });
const MAX = { calls: 200, alerts: 200, sms: 300, jobs: 1000 };

export class Store {
  constructor(file) {
    this.file = file;
    this.data = EMPTY();
    if (file && fs.existsSync(file)) {
      try { this.data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { this.data = EMPTY(); }
    }
    this.timer = null;
  }
  save() {
    if (!this.file) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 50);
  }
  flush() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
  trim(key) {
    const arr = this.data[key];
    if (arr.length > MAX[key]) arr.splice(0, arr.length - MAX[key]);
  }
  jobs() { return this.data.jobs; }
  addJob(job) { this.data.jobs.push(job); this.trim("jobs"); this.save(); return job; }
  addNote(jobId, text) {
    const j = this.data.jobs.find((x) => x.id === jobId);
    if (j) { (j.notes ||= []).push(text); this.save(); }
  }
  addAlert(alert) { this.data.alerts.push(alert); this.trim("alerts"); this.save(); return alert; }
  addSms(sms) { this.data.sms.push(sms); this.trim("sms"); this.save(); return sms; }
  upsertCall(state, extra = {}) {
    const rec = {
      id: state.id, callSid: state.callSid, from: state.from, channel: state.channel,
      lang: state.lang, startedLang: state.startedLang, languageSwitches: state.languageSwitches,
      stage: state.stage, emergency: state.emergency, code: state.code, handoff: state.handoff,
      transcript: state.transcript, createdAt: state.createdAt, ...extra,
    };
    const i = this.data.calls.findIndex((c) => c.id === state.id);
    if (i >= 0) this.data.calls[i] = { ...this.data.calls[i], ...rec };
    else { this.data.calls.push(rec); this.trim("calls"); }
    this.save();
  }
  reset() { this.data = EMPTY(); this.save(); }
  snapshot() { return this.data; }
}
