// One caller turn, shared by the live phone path (Conversation Relay) and the web simulator:
// optional LLM hints -> deterministic engine -> side effects (store, alerts, SMS).
import { handleTurn, smsForJob, smsForEmergency, displayPhone } from "../shared/engine.js";
import { localParts } from "../shared/scheduler.js";

export async function processTurn(app, state, text, { langHint = null } = {}) {
  const now = app.now();
  const today = localParts(now, app.config.business.timeZone).date;
  let llmHints = null;
  try { llmHints = await app.llm.extract(state, text, today); } catch { llmHints = null; }
  const hints = { ...(llmHints || {}) };
  if (langHint) hints.lang = String(langHint).slice(0, 2).toLowerCase();
  const result = handleTurn(state, text, { now, jobs: app.store.jobs(), config: app.config.business, hints });
  const effects = [];
  for (const a of result.actions) {
    if (a.type === "emergency") {
      app.store.addAlert({ id: "alert_" + now.getTime().toString(36), at: now.toISOString(), callId: state.id, kind: a.kind, text: a.text, from: state.from, lang: state.lang });
      effects.push(app.sms.send(app.config.contractorPhone, smsForEmergency(state, a.kind, a.text), { kind: "emergency", callId: state.id }));
    } else if (a.type === "book") {
      app.store.addJob(a.job);
      effects.push(app.sms.send(app.config.contractorPhone, smsForJob(a.job, app.config.business), { kind: "job", callId: state.id, jobId: a.job.id }));
      if (app.config.sendCallerSms && a.job.phone) {
        const body = a.job.lang === "es"
          ? app.config.business.businessName + ": su cita quedó registrada. Código " + a.job.code + ". Le llamaremos para confirmar."
          : app.config.business.businessName + ": your visit is booked. Code " + a.job.code + ". We'll call to confirm.";
        effects.push(app.sms.send(a.job.phone, body, { kind: "caller", callId: state.id, jobId: a.job.id }));
      }
    } else if (a.type === "note") {
      app.store.addNote(a.jobId, a.text);
    } else if (a.type === "handoff") {
      app.store.addAlert({ id: "alert_" + now.getTime().toString(36) + "h", at: now.toISOString(), callId: state.id, kind: "handoff", text: a.text, from: state.from, lang: state.lang });
      effects.push(app.sms.send(app.config.contractorPhone, "Callback requested via Contesta from " + (displayPhone(state.slots.phone || state.from) || "web caller") + " (" + (state.lang === "es" ? "Spanish" : "English") + "): \"" + String(a.text).slice(0, 120) + "\"", { kind: "handoff", callId: state.id }));
    }
  }
  await Promise.all(effects);
  app.store.upsertCall(state, { updatedAt: now.toISOString() });
  return { ...result, llm: llmHints ? { provider: app.llm.provider, ms: llmHints._ms } : null };
}
