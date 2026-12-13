// Runtime configuration from environment variables. Everything is optional:
// with no keys at all, Contesta runs in demo mode (SMS logged, rules-only NLU).
import { DEFAULT_CONFIG } from "../shared/engine.js";

export function loadConfig(env = process.env) {
  const business = {
    ...DEFAULT_CONFIG,
    businessName: env.BUSINESS_NAME || DEFAULT_CONFIG.businessName,
    timeZone: env.BUSINESS_TIMEZONE || DEFAULT_CONFIG.timeZone,
    crews: Number(env.CREWS || DEFAULT_CONFIG.crews),
    handoffNumber: env.HANDOFF_NUMBER || "",
  };
  return {
    port: Number(env.PORT || 3000),
    publicBaseUrl: (env.PUBLIC_BASE_URL || "").replace(/\/$/, ""),
    dataFile: env.DATA_FILE || "./data/contesta.json",
    business,
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID || "",
      authToken: env.TWILIO_AUTH_TOKEN || "",
      phoneNumber: env.TWILIO_PHONE_NUMBER || "",
      validateSignature: env.VALIDATE_TWILIO_SIGNATURE !== "false",
    },
    contractorPhone: env.CONTRACTOR_PHONE || "",
    sendCallerSms: env.SEND_CALLER_SMS === "true",
    relay: {
      languageMode: env.CR_LANGUAGE_MODE === "multi" ? "multi" : "switch",
      langEn: env.LANG_EN || "en-US",
      langEs: env.LANG_ES || "es-US",
      ttsProvider: env.TTS_PROVIDER || "ElevenLabs",
      transcriptionProvider: env.STT_PROVIDER || "Deepgram",
      voiceEn: env.VOICE_EN || "",
      voiceEs: env.VOICE_ES || "",
    },
    llm: {
      provider: env.LLM_PROVIDER || (env.GEMINI_API_KEY ? "gemini" : env.GROQ_API_KEY ? "groq" : "none"),
      geminiKey: env.GEMINI_API_KEY || "",
      geminiModel: env.GEMINI_MODEL || "gemini-2.5-flash",
      groqKey: env.GROQ_API_KEY || "",
      groqModel: env.GROQ_MODEL || "llama-3.1-8b-instant",
      timeoutMs: Number(env.LLM_TIMEOUT_MS || 2500),
    },
    demo: {
      callKey: env.DEMO_CALL_KEY || "",
      allowReset: env.ALLOW_DEMO_RESET !== "false",
    },
  };
}

export function twilioLive(cfg) {
  return Boolean(cfg.twilio.accountSid && cfg.twilio.authToken && cfg.twilio.phoneNumber);
}
