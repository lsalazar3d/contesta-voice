// Conversation Relay WebSocket session: Twilio does speech-to-text, text-to-speech,
// interruptions and turn-taking; we receive "prompt" text and answer with "text" tokens.
import { createSession, greeting } from "../shared/engine.js";
import { processTurn } from "./pipeline.js";

export class RelaySession {
  constructor(app, send) {
    this.app = app;
    this.send = (obj) => send(JSON.stringify(obj));
    this.state = null;
    this.gen = 0;
    this.endTimer = null;
  }

  langCode(lang) {
    return lang === "es" ? this.app.config.relay.langEs : this.app.config.relay.langEn;
  }

  speak(text, lang) {
    const sentences = String(text).match(/[^.!?]+[.!?]*\s*/g) || [String(text)];
    sentences.forEach((s, i) => {
      this.send({ type: "text", token: s, last: i === sentences.length - 1, lang: this.langCode(lang), interruptible: true });
    });
  }

  async onMessage(raw) {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    switch (msg.type) {
      case "setup": return this.onSetup(msg);
      case "prompt": return this.onPrompt(msg);
      case "interrupt": return this.onInterrupt(msg);
      case "dtmf": return this.onDtmf(msg);
      case "error":
        this.app.log("relay error", msg.description || msg);
        return;
      default:
        return;
    }
  }

  onSetup(msg) {
    const p = msg.customParameters || {};
    this.state = createSession({ callSid: msg.callSid, from: msg.from || "", channel: "phone", lang: p.lang === "es" ? "es" : "en", now: this.app.now() });
    this.app.store.upsertCall(this.state, { to: msg.to || "", direction: msg.direction || "inbound" });
    for (const g of greeting(this.state, this.app.config.business)) this.speak(g.text, g.lang);
  }

  async onPrompt(msg) {
    if (!this.state) this.onSetup({ callSid: "unknown", from: "" });
    if (msg.last === false) return; // partial prompt; wait for the full turn
    const text = String(msg.voicePrompt || "").trim();
    const gen = ++this.gen;
    const before = this.state.lang;
    const res = await processTurn(this.app, this.state, text, { langHint: msg.lang || null });
    if (gen !== this.gen) return; // caller spoke again; a newer turn owns the reply
    if (res.lang !== before && this.app.config.relay.languageMode !== "multi") {
      this.send({ type: "language", ttsLanguage: this.langCode(res.lang), transcriptionLanguage: this.langCode(res.lang) });
    }
    this.speak(res.reply, res.lang);
    const end = res.actions.find((a) => a.type === "end");
    if (end) {
      const handoff = res.actions.find((a) => a.type === "handoff");
      const delay = Math.min(12000, Math.max(1500, res.reply.length * 70));
      this.endTimer = setTimeout(() => {
        this.send({ type: "end", handoffData: JSON.stringify(handoff ? { reason: "handoff", mode: handoff.mode, to: handoff.to || "" } : { reason: end.reason }) });
      }, this.app.endDelay ?? delay);
    }
    return res;
  }

  onInterrupt(msg) {
    this.gen++;
    if (!this.state) return;
    const last = [...this.state.transcript].reverse().find((m) => m.role === "agent");
    if (last) {
      last.interrupted = true;
      last.heard = String(msg.utteranceUntilInterrupt || "");
    }
    this.app.store.upsertCall(this.state);
  }

  async onDtmf(msg) {
    const map = { "0": "representative", "1": "in English please", "2": "en español por favor" };
    const text = map[String(msg.digit)];
    if (text) return this.onPrompt({ voicePrompt: text, last: true });
  }

  onClose() {
    clearTimeout(this.endTimer);
    if (this.state) this.app.store.upsertCall(this.state, { endedAt: this.app.now().toISOString() });
  }
}
