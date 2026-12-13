// TwiML builders for the inbound call webhook and the Conversation Relay action callback.
export function xmlEscape(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function relayTwiml({ wsUrl, actionUrl, relay, params = {} }) {
  const attrs = [
    ["url", wsUrl],
    ["language", relay.langEn],
    ["ttsProvider", relay.ttsProvider],
    ["transcriptionProvider", relay.transcriptionProvider],
    ["interruptible", "any"],
    ["reportInputDuringAgentSpeech", "speech"],
    ["dtmfDetection", "true"],
  ];
  if (relay.languageMode === "multi") attrs.push(["transcriptionLanguage", "multi"]);
  if (relay.voiceEn) attrs.push(["voice", relay.voiceEn]);
  const langEl = (code, voice) => '      <Language code="' + xmlEscape(code) + '" ttsProvider="' + xmlEscape(relay.ttsProvider) + '" transcriptionProvider="' + xmlEscape(relay.transcriptionProvider) + '"' + (voice ? ' voice="' + xmlEscape(voice) + '"' : "") + " />";
  const paramEls = Object.entries(params).map(([k, v]) => '      <Parameter name="' + xmlEscape(k) + '" value="' + xmlEscape(String(v)) + '" />');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    '  <Connect action="' + xmlEscape(actionUrl) + '">',
    "    <ConversationRelay " + attrs.map(([k, v]) => k + '="' + xmlEscape(v) + '"').join(" ") + ">",
    langEl(relay.langEn, relay.voiceEn),
    langEl(relay.langEs, relay.voiceEs),
    ...paramEls,
    "    </ConversationRelay>",
    "  </Connect>",
    "</Response>",
  ].join("\n");
}

// After the relay session ends: transfer to a person, apologize on error, or hang up.
export function actionTwiml(body = {}) {
  let handoff = null;
  try { handoff = body.HandoffData ? JSON.parse(body.HandoffData) : null; } catch { handoff = null; }
  if (handoff && handoff.mode === "transfer" && /^\+\d{8,15}$/.test(handoff.to || "")) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Dial>' + xmlEscape(handoff.to) + "</Dial>\n</Response>";
  }
  if (body.ErrorCode || body.SessionStatus === "failed") {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Say language="en-US">Sorry, we are having trouble right now. Please call back in a few minutes.</Say>\n  <Say language="es-US">Lo sentimos, tenemos un problema. Por favor llame de nuevo en unos minutos.</Say>\n  <Hangup />\n</Response>';
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Hangup />\n</Response>';
}
