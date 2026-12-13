// Rule-based understanding for English and Spanish. Works with zero API keys.
// An optional LLM (see src/llm.js) can add hints on top, but these rules are
// the safety net: emergencies, phone numbers and dates never depend on a model.
import { addDays, localParts } from "./scheduler.js";

export function norm(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[¿¡]/g, " ");
}
function words(n) {
  return n.split(/[^a-z0-9']+/).filter(Boolean);
}

const ES_WORDS = new Set("hola buenos buenas dias tardes noches necesito tengo tiene mi mis se rompio roto rota agua aire acondicionado calefaccion gracias por favor nombre llamo manana tarde casa esta estan es una un el la los las del que con para hay puede pueden quiero quisiera ayuda fuga tuberia luz senor senora espanol hablar hablo si claro bueno vale numero direccion cuando hoy lunes martes miercoles jueves viernes sabado domingo urgente emergencia ahora mismo inundando funciona sirve tambien pero porque donde cocina bano techo jardin cesped arbol usted ustedes mejor despues primero perfecto correcto dale".split(" "));
const EN_WORDS = new Set("hi hello hey good morning afternoon evening i i'm im need have has my the an is are it's its broke broken burst leaking leak water air conditioner heat heater thanks thank please name tomorrow today house home can could would want help yes yeah yep what this that there with for to of and pipe working english sure okay but because where kitchen bathroom roof yard lawn tree you better after first perfect correct sounds great".split(" "));

export function languageScores(text) {
  const n = norm(text);
  let es = 0, en = 0;
  for (const w of words(n)) {
    if (ES_WORDS.has(w)) es++;
    if (EN_WORDS.has(w)) en++;
  }
  if (/[ñ¿¡]/.test(String(text))) es += 2;
  return { en, es };
}

export function explicitLanguageRequest(text) {
  const n = norm(text);
  if (/\b(en espanol|habla(s|n)? espanol|in spanish|speak spanish|spanish please|espanol por favor)\b/.test(n)) return "es";
  if (/\b(in english|speak english|english please|en ingles|habla(s|n)? ingles)\b/.test(n)) return "en";
  return null;
}

// Decide which language the caller is using now.
// conservative=true while collecting names, numbers and addresses, where a
// street name like "Oak Street" or "Calle Palma" says nothing about the caller's language.
export function detectLanguage(text, current = "en", hint = null, conservative = false) {
  const req = explicitLanguageRequest(text);
  if (req) return req;
  const s = languageScores(text);
  const other = current === "es" ? "en" : "es";
  const cur = s[current], oth = s[other];
  const h = hint ? String(hint).slice(0, 2).toLowerCase() : null;
  const need = conservative ? 3 : 2;
  if (h === other && oth >= need - 1 && oth > cur) return other;
  if (oth >= need && oth > cur * 1.5) return other;
  return current;
}

const NUM_WORDS = { zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  cero: "0", uno: "1", una: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9" };

export function extractPhone(text) {
  const n = norm(text);
  // Join digit words and digit groups into one run, then look for 10 or 11 digits.
  const toks = n.split(/[\s,.\-()+]+/).filter(Boolean);
  let run = "", best = "";
  for (const tk of toks) {
    if (/^\d+$/.test(tk)) run += tk;
    else if (NUM_WORDS[tk] && (run.length > 0 || tk !== "o")) run += NUM_WORDS[tk];
    else { if (run.length > best.length) best = run; run = ""; }
  }
  if (run.length > best.length) best = run;
  if (best.length === 11 && best[0] === "1") best = best.slice(1);
  if (best.length === 10) return "+1" + best;
  return null;
}

export function usesCallerId(text) {
  const n = norm(text);
  return /\b(this number|same number|this one|the one i'?m calling from|number i'?m calling from|calling from|that works|use it|yes|yeah|yep|sure|este numero|este mismo|el mismo|ese mismo|desde el que llamo|del que llamo|si|claro|esta bien)\b/.test(n);
}

const EMERGENCIES = [
  { kind: "gas", job: "plumbing", re: /\b(smell (of )?gas|gas (smell|leak)|smells like gas|huele a gas|olor a gas|fuga de gas)\b/ },
  { kind: "water", job: "plumbing", re: /\b(burst|bursting|flood(ing|ed)?|water everywhere|pipe (broke|broken|burst|exploded)|(broke|broken|burst) pipe|water heater (is )?(leaking everywhere|burst)|tuberia (rota|reventada|se rompio|explot)|se (rompio|reviento) (la|una) (tuberia|pipa)|se esta inundando|inundacion|inundado|agua por todos lados|pipa rota)\b/ },
  { kind: "sewage", job: "plumbing", re: /\b(sewage|sewer (backup|backing up)|toilet(s)? (is |are )?overflowing|aguas negras|se desborda el inodoro|drenaje tapado y sale)\b/ },
  { kind: "electrical", job: "electrical", re: /\b(sparks?|sparking|burning smell|smell(s)? (like )?burning|smoke|smoking outlet|chispas?|chispea|humo|olor a quemado|huele a quemado)\b/ },
  { kind: "heat", job: "hvac", re: /\b(no (ac|a\/c|air|cooling|heat)|ac (is )?(not working|stopped|broke|out|died)|air conditioning (is )?(not working|out|broke)|sin aire|sin calefaccion|no (funciona|sirve|enfria|prende) el aire|el aire (no funciona|no sirve|no enfria|se dano))\b/, needsUrgency: true },
];
const URGENCY = /\b(emergency|urgent|right now|asap|baby|newborn|elderly|grandma|grandpa|oxygen|emergencia|urgente|ahora mismo|bebe|recien nacido|anciano|ancianos|abuela|abuelo)\b/;

export function extractEmergency(text) {
  const n = norm(text);
  for (const e of EMERGENCIES) {
    if (e.re.test(n)) {
      if (e.needsUrgency && !URGENCY.test(n)) return { kind: e.kind, job: e.job, emergency: false };
      return { kind: e.kind, job: e.job, emergency: true };
    }
  }
  if (/\b(emergency|emergencia|urgente)\b/.test(n)) return { kind: "general", job: null, emergency: true };
  return null;
}

const JOBS = [
  { job: "plumbing", re: /\b(plumb\w*|pipe|pipes|leak\w*|drain|clog\w*|toilet|faucet|sink|water heater|sewer|plomer\w*|plomero|tuberia|tubo|fuga|gotea|goteo|desague|drenaje|tapad[oa]|inodoro|lavamanos|fregadero|calentador|llave|pipa)\b/ },
  { job: "hvac", re: /\b(ac|a\/c|air condition\w*|hvac|furnace|heat pump|heater|heating|thermostat|cooling|no heat|aire|acondicionado|calefaccion|termostato|minisplit|mini split|enfria)\b/ },
  { job: "electrical", re: /\b(electric\w*|outlet|breaker|panel|wiring|lights?|power|socket|ceiling fan|electric\w*|enchufe|toma ?corriente|luz|luces|cables?|corriente|electricidad|breakers?|apagon)\b/ },
  { job: "landscaping", re: /\b(lawn|grass|mow\w*|landscap\w*|yard|tree|trees|hedge|sprinkler|irrigation|mulch|cesped|grama|zacate|jardin\w*|arbol|arboles|poda\w*|riego|aspersor\w*)\b/ },
];
export function extractJob(text) {
  const n = norm(text);
  for (const j of JOBS) if (j.re.test(n)) return j.job;
  return null;
}

const NAME_STOP = new Set("about calling having just here looking wondering trying the a an my calling from with at and y mi de del en con por para que having needing interested not going really so very".split(" "));
function titleCase(s) {
  return s.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}
export function extractName(text, expecting = false) {
  const raw = String(text || "").replace(/[.,!?¿¡]/g, " ").trim();
  const m = raw.match(/\b(?:my name is|my name's|name is|this is|i am|i'm|it's|me llamo|mi nombre es|soy|habla|le habla|con)\s+([A-Za-zÀ-ÿ'\-]+(?:\s+[A-Za-zÀ-ÿ'\-]+){0,2})/i);
  const take = (cand) => {
    const parts = [];
    for (const w of cand.split(/\s+/)) {
      if (NAME_STOP.has(norm(w))) break;
      parts.push(w);
    }
    if (!parts.length) return null;
    // Avoid catching job words like "I'm having a leak".
    if (extractJob(parts.join(" ")) || /\d/.test(parts.join(""))) return null;
    return titleCase(parts.join(" "));
  };
  if (m) {
    const lead = norm(m[0]);
    // "i'm" / "it's" / "soy" / "con" only count as a name intro when we asked for a name or the word is capitalized.
    const weak = /^(i'm|i am|it's|soy|con|habla|this is)/.test(lead);
    const capital = /^[A-ZÀ-Ý]/.test(m[1]);
    if (!weak || expecting || capital) {
      const got = take(m[1]);
      if (got) return got;
    }
  }
  if (expecting) {
    const cleaned = raw.replace(/^(yes|yeah|sure|ok|okay|hi|si|claro|bueno|it's|its|es|soy|my name is|me llamo)\s+/i, "").trim();
    const ws = cleaned.split(/\s+/).filter(Boolean);
    if (ws.length >= 1 && ws.length <= 3 && !/\d/.test(cleaned) && !extractJob(cleaned) && !/\b(no|yes|si)\b/i.test(cleaned)) return take(cleaned);
  }
  return null;
}

const STREET = "(street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|way|place|pl|circle|cir|trail|trl|parkway|pkwy|highway|hwy|terrace|ter|loop|run|path)";
export function extractAddress(text, expecting = false) {
  const raw = String(text || "").trim();
  const en = raw.match(new RegExp("\\b\\d{1,6}\\s+(?:[A-Za-zÀ-ÿ0-9.'\\-]+\\s+){0,5}" + STREET + "\\b\\.?(?:[,\\s]+(?:apt|apartment|unit|suite|#)\\s*\\w+)?(?:[,\\s]+[A-Za-zÀ-ÿ.' ]{2,30})?", "i"));
  if (en) return cleanAddr(en[0]);
  const es = raw.match(/\b(?:calle|avenida|ave\.?|camino|carretera|boulevard|bulevar)\s+[A-Za-zÀ-ÿ0-9.' \-]{2,40}?\s*(?:#|numero|número|n[uú]m\.?)?\s*\d{1,6}\b(?:[,\s]+[A-Za-zÀ-ÿ.' ]{2,30})?/i);
  if (es) return cleanAddr(es[0]);
  const es2 = raw.match(/\b\d{1,6}\s+(?:calle|avenida|camino)\s+[A-Za-zÀ-ÿ0-9.' \-]{2,40}/i);
  if (es2) return cleanAddr(es2[0]);
  if (expecting && /\d/.test(raw) && !extractPhone(raw)) {
    return cleanAddr(raw.replace(/^(it's|its|it is|the address is|my address is|i'm at|we're at|i live at|es|es en|vivo en|estoy en|la direccion es|la dirección es|mi direccion es|mi dirección es)\s+/i, ""));
  }
  return null;
}
function cleanAddr(s) {
  return s.replace(/\s+/g, " ").replace(/[.,\s]+$/, "").trim();
}

const DAYS_EN = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAYS_ES = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

// Returns { date?, window?, asap?, firstAvailable? } or null.
export function extractTime(text, now, timeZone) {
  let n = norm(text);
  const out = {};
  if (/\b(asap|as soon as possible|right away|right now|immediately|lo antes posible|cuanto antes|ahora mismo|inmediatamente|lo mas pronto)\b/.test(n)) out.asap = true;
  if (/\b(first available|earliest|next available|whenever|any time|anytime|el primero disponible|lo que tengan|cuando puedan|el mas pronto|primer horario|cualquier hora)\b/.test(n)) out.firstAvailable = true;
  // Spanish: "por la mañana" is a window, bare "mañana" is tomorrow.
  if (/\b(por|en|de) la manana\b/.test(n)) { out.window = "morning"; n = n.replace(/\b(por|en|de) la manana\b/g, " "); }
  if (/\b(por|en|de) la tarde\b/.test(n)) { out.window = "afternoon"; n = n.replace(/\b(por|en|de) la tarde\b/g, " "); }
  if (/\b(por|en|de) la noche|al anochecer\b/.test(n)) { out.window = "evening"; n = n.replace(/\b(por|en|de) la noche\b/g, " "); }
  if (/\bmorning\b/.test(n)) out.window = "morning";
  if (/\bafternoon\b/.test(n)) out.window = "afternoon";
  if (/\b(evening|tonight|after work)\b/.test(n)) out.window = "evening";
  const hm = n.match(/\b(?:at|around|a las|tipo|como a las)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|a\.m\.|pm|p\.m\.)?\b/);
  if (!out.window && hm && (hm[3] || /\b(at|around|a las)\b/.test(hm[0]))) {
    let h = Number(hm[1]);
    const ap = hm[3] ? hm[3][0] : null;
    if (ap === "p" && h < 12) h += 12;
    if (!ap && h >= 1 && h <= 6) h += 12;
    if (h >= 7 && h < 12) out.window = "morning";
    else if (h >= 12 && h < 16) out.window = "afternoon";
    else if (h >= 16 && h <= 20) out.window = "evening";
  }
  const lp = localParts(now, timeZone);
  if (/\b(today|tonight|hoy|esta noche|esta tarde)\b/.test(n)) out.date = lp.date;
  if (/\b(day after tomorrow|pasado manana)\b/.test(n)) out.date = addDays(lp.date, 2);
  else if (/\b(tomorrow|manana)\b/.test(n)) out.date = addDays(lp.date, 1);
  const w = words(n);
  for (let i = 0; i < 7; i++) {
    if (w.includes(DAYS_EN[i]) || w.includes(DAYS_ES[i])) {
      out.date = addDays(lp.date, (i - lp.dow + 7) % 7);
    }
  }
  if (out.asap && !out.date) out.date = lp.date;
  return Object.keys(out).length ? out : null;
}

export function yesNo(text) {
  const n = norm(text).trim();
  if (/^(no|nope|nah|not really|that's wrong|thats wrong|incorrect|wrong)\b/.test(n) || /\b(no,? (that's|thats|es) (not|incorrecto)|esta mal|no es correcto)\b/.test(n)) return "no";
  if (/\b(yes|yeah|yep|yup|correct|sure|sounds good|that works|perfect|please do|go ahead|book it|that's right|thats right|right|ok|okay|si|claro|correcto|esta bien|perfecto|dale|vale|por favor|adelante|eso es|asi es|me funciona|funciona)\b/.test(n)) return "yes";
  if (/^no\b/.test(n)) return "no";
  return null;
}

export function wantsHuman(text) {
  return /\b(human|real person|representative|operator|agent|talk to (someone|a person)|speak (to|with) (someone|a person)|persona real|una persona|representante|operador|hablar con alguien|con alguien)\b/.test(norm(text));
}

export function isGoodbye(text) {
  return /\b(bye|goodbye|that's all|thats all|that's it|thats it|nothing else|no thanks|no thank you|we're good|im good|i'm good|adios|eso es todo|nada mas|es todo|no gracias|hasta luego)\b/.test(norm(text));
}

export function faqTopic(text) {
  const n = norm(text);
  if (/\b(how much|price|cost|charge|fee|cuanto cuesta|cuanto cobran|precio|costo|cobran)\b/.test(n)) return "price";
  if (/\b(hours|open|close|what time do you|horario|abren|cierran|a que hora)\b/.test(n)) return "hours";
  if (/\b(are you (a )?(robot|bot|real|human|ai)|is this (a )?(robot|bot|recording)|eres (un )?robot|es (un )?robot|eres real|es una grabacion|inteligencia artificial)\b/.test(n)) return "robot";
  return null;
}
