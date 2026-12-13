// Optional language-model understanding on a free tier (Google Gemini API or Groq).
// The model only EXTRACTS structured fields from what the caller said; replies,
// safety guidance and bookings stay deterministic so nothing is invented on a live call.
// With no key, or on timeout / bad output, this returns null and rules take over.

const SCHEMA_HINT = '{"lang":"en|es|null","name":string|null,"phone":"+1XXXXXXXXXX"|null,"address":string|null,"jobType":"plumbing|hvac|electrical|landscaping|general"|null,"issue":string|null,"emergency":boolean|null,"date":"YYYY-MM-DD"|null,"window":"morning|afternoon|evening"|null,"yes_no":"yes|no"|null,"wants_human":boolean|null}';

export function buildPrompt(state, text, today) {
  const recent = state.transcript.slice(-6).map((m) => m.role + ": " + m.text).join("\n");
  return [
    "You extract booking details from a phone call to a home-service contractor (plumbing, HVAC, electrical, landscaping).",
    "The caller may speak English or Spanish and may switch languages. Today is " + today + ".",
    "The receptionist is currently asking for: " + state.stage + ".",
    "Known so far: " + JSON.stringify(state.slots),
    "Recent conversation:\n" + recent,
    "Latest caller utterance: " + JSON.stringify(text),
    "Return ONLY a JSON object with these keys (null when not stated in the latest utterance; never guess): " + SCHEMA_HINT,
  ].join("\n");
}

const JOBS = new Set(["plumbing", "hvac", "electrical", "landscaping", "general"]);
const WINS = new Set(["morning", "afternoon", "evening"]);

export function sanitizeHints(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  if (raw.lang === "en" || raw.lang === "es") out.lang = raw.lang;
  if (typeof raw.name === "string" && raw.name.length <= 60 && !/\d/.test(raw.name)) out.name = raw.name.trim();
  if (typeof raw.phone === "string" && /^\+1\d{10}$/.test(raw.phone)) out.phone = raw.phone;
  if (typeof raw.address === "string" && /\d/.test(raw.address) && raw.address.length <= 120) out.address = raw.address.trim();
  if (JOBS.has(raw.jobType)) out.jobType = raw.jobType;
  if (typeof raw.issue === "string" && raw.issue.length <= 200) out.issue = raw.issue.trim();
  if (raw.emergency === true) out.emergency = true;
  if (typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) out.date = raw.date;
  if (WINS.has(raw.window)) out.window = raw.window;
  if (raw.yes_no === "yes" || raw.yes_no === "no") out.yes_no = raw.yes_no;
  if (raw.wants_human === true) out.wants_human = true;
  return out;
}

function parseJson(text) {
  if (!text) return null;
  const m = String(text).match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch { return null; }
}

export function createLlm(cfg, fetchImpl = globalThis.fetch) {
  const c = cfg.llm;
  const enabled = (c.provider === "gemini" && c.geminiKey) || (c.provider === "groq" && c.groqKey);
  async function call(prompt) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), c.timeoutMs);
    try {
      if (c.provider === "gemini") {
        const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(c.geminiModel) + ":generateContent";
        const res = await fetchImpl(url, {
          method: "POST", signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": c.geminiKey },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }),
        });
        if (!res.ok) return null;
        const j = await res.json();
        return parseJson(j?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "");
      }
      const res = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.groqKey },
        body: JSON.stringify({ model: c.groqModel, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }),
      });
      if (!res.ok) return null;
      const j = await res.json();
      return parseJson(j?.choices?.[0]?.message?.content || "");
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    enabled: Boolean(enabled),
    provider: enabled ? c.provider : "none",
    async extract(state, text, today) {
      if (!enabled) return null;
      const started = Date.now();
      const raw = await call(buildPrompt(state, text, today));
      const hints = sanitizeHints(raw);
      if (hints) hints._ms = Date.now() - started;
      return hints;
    },
  };
}
