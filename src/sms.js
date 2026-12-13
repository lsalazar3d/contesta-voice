// SMS via the Twilio Messaging REST API (plain fetch, no SDK).
// Without credentials it records the message as "mock" so demos still show it.
export function createSms(cfg, store, fetchImpl = globalThis.fetch) {
  const live = Boolean(cfg.twilio.accountSid && cfg.twilio.authToken && cfg.twilio.phoneNumber);
  async function send(to, body, meta = {}) {
    const rec = { id: "sms_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), to: to || "(contractor phone not set)", body, at: new Date().toISOString(), status: "mock", ...meta };
    if (!live || !to) {
      rec.status = "mock";
      store.addSms(rec);
      return rec;
    }
    try {
      const url = "https://api.twilio.com/2010-04-01/Accounts/" + cfg.twilio.accountSid + "/Messages.json";
      const auth = "Basic " + btoa(cfg.twilio.accountSid + ":" + cfg.twilio.authToken);
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: to, From: cfg.twilio.phoneNumber, Body: body }).toString(),
      });
      const json = await res.json().catch(() => ({}));
      rec.status = res.ok ? "sent" : "failed";
      rec.sid = json.sid;
      if (!res.ok) rec.error = json.message || "HTTP " + res.status;
    } catch (e) {
      rec.status = "failed";
      rec.error = String(e.message || e);
    }
    store.addSms(rec);
    return rec;
  }
  return { send, live };
}
