import { LocalBackend, ServerBackend } from "/local-backend.js";
import { displayPhone } from "/shared/engine.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let backend, mode, session = null, lang = "en", busy = false, recognition = null, running = false;

async function pickBackend() {
  if (window.CONTESTA_STATIC) return new LocalBackend();
  try { const b = new ServerBackend(); await b.state(); return b; } catch { return new LocalBackend(); }
}

function badge(text, cls = "") { return '<span class="badge ' + cls + '">' + esc(text) + "</span>"; }

async function refresh() {
  let s;
  try { s = await backend.state(); } catch { return; }
  mode = s.mode;
  $("badges").innerHTML = [
    mode.server ? (mode.twilio ? badge("Twilio: live", "on") : badge("Twilio: not connected (demo)", "off")) : badge("Static demo: runs in your browser", "off"),
    badge("SMS: " + mode.sms, mode.sms === "live" ? "on" : "off"),
    badge("Understanding: " + (mode.llm === "none" ? "rules (no API key)" : mode.llm + " + rules"), mode.llm === "none" ? "" : "on"),
  ].join("");
  $("biz").textContent = "Demo business (fictional): " + s.business.name + " · time zone " + s.business.timeZone + " · " + s.business.crews + " crew";
  if (s.phoneNumber) { $("dial").hidden = false; $("dial").textContent = "📞 Call the live line: " + displayPhone(s.phoneNumber); }
  const spanishCalls = s.calls.filter((c) => c.transcript?.some((m) => m.role === "caller" && m.lang === "es")).length;
  $("stats").innerHTML = [
    ["Jobs booked", s.jobs.length], ["Emergencies", s.alerts.filter((a) => a.kind !== "handoff").length],
    ["Calls", s.calls.length], ["Calls with Spanish", spanishCalls],
  ].map(([k, v]) => '<div class="stat"><b>' + v + "</b><span>" + k + "</span></div>").join("");
  $("alerts").innerHTML = s.alerts.length ? s.alerts.map((a) => "<li><b>" + (a.kind === "handoff" ? "Callback request" : "EMERGENCY · " + esc(a.kind)) + '</b> <span class="lang ' + a.lang + '">' + (a.lang || "en").toUpperCase() + "</span><br>“" + esc(a.text) + "”<br><small>" + new Date(a.at).toLocaleString() + "</small></li>").join("") : '<li class="none">No emergencies yet.</li>';
  $("jobs").querySelector("tbody").innerHTML = s.jobs.length ? s.jobs.map((j) => '<tr class="' + (j.emergency ? "em" : "") + '"><td><b>' + esc(j.code) + "</b>" + (j.emergency ? '<br><small style="color:var(--warn)">EMERGENCY</small>' : "") + "</td><td>" + (j.emergency ? "ASAP" : esc(j.date) + "<br><small>" + esc(j.window) + "</small>") + "</td><td>" + esc(j.name) + "<br><small>" + esc(displayPhone(j.phone)) + "<br>" + esc(j.address) + "</small></td><td>" + esc(j.jobType) + "<br><small>" + esc(String(j.issue).slice(0, 80)) + "</small></td><td><span class=\"lang " + j.lang + '">' + j.lang.toUpperCase() + "</span></td></tr>").join("") : '<tr><td colspan="5" class="hint">No jobs yet. Start a call.</td></tr>';
  $("smsHint").textContent = mode.sms === "live" ? "Sent through Twilio Messaging" : "Not sent: shown as they would be sent once Twilio is connected";
  $("sms").innerHTML = s.sms.length ? s.sms.map((m) => '<li><span class="st ' + esc(m.status) + '">' + esc(m.status) + "</span>" + esc(m.body) + "</li>").join("") : '<li class="none">No messages yet.</li>';
  $("calls").innerHTML = s.calls.length ? s.calls.map((c) => "<li><details><summary>" + (c.channel === "phone" ? "📞 " + esc(displayPhone(c.from) || "phone call") : "💻 simulator") + " · " + esc(c.stage) + (c.code ? " · " + esc(c.code) : "") + (c.languageSwitches ? " · switched language ×" + c.languageSwitches : "") + "</summary><ul class=\"tx\">" + (c.transcript || []).map((m) => '<li class="' + m.role + (m.interrupted ? " cut" : "") + '"><b>' + (m.role === "agent" ? "Contesta" : "Caller") + '</b> <span class="lang ' + m.lang + '">' + (m.lang || "en").toUpperCase() + "</span> " + esc(m.text) + "</li>").join("") + "</ul></details></li>").join("") : '<li class="none">No calls yet.</li>';
}

function addMsg(role, text, l) {
  const c = $("convo");
  c.querySelector(".empty")?.remove();
  const d = document.createElement("div");
  d.className = "msg " + role;
  d.innerHTML = '<span class="meta">' + (role === "agent" ? "Contesta" : "Caller") + ' <span class="lang ' + l + '">' + l.toUpperCase() + "</span></span>" + esc(text);
  c.appendChild(d);
  c.scrollTop = c.scrollHeight;
}
function addEvent(text, cls = "") {
  const c = $("convo");
  const d = document.createElement("div");
  d.className = "msg event " + cls;
  d.textContent = text;
  c.appendChild(d);
  c.scrollTop = c.scrollHeight;
}

function speak(text, l) {
  if (!$("voiceToggle").checked || !("speechSynthesis" in window)) return Promise.resolve();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = l === "es" ? "es-US" : "en-US";
    const v = speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().startsWith(l));
    if (v) u.voice = v;
    u.onend = resolve; u.onerror = resolve;
    speechSynthesis.speak(u);
    setTimeout(resolve, Math.min(15000, text.length * 90));
  });
}

function renderSlots(slots) {
  const labels = { jobType: "Job", name: "Name", phone: "Callback", address: "Address", date: "Date", window: "Window" };
  $("slots").innerHTML = Object.entries(labels).map(([k, label]) => "<div><b>" + label + "</b><span>" + esc(k === "phone" ? displayPhone(slots?.[k]) : slots?.[k] ?? "—") + "</span></div>").join("");
}

function setLive(on) {
  $("startBtn").disabled = on; $("hangBtn").disabled = !on; $("input").disabled = !on; $("sendBtn").disabled = !on;
  $("status").textContent = on ? "On call · " + (lang === "es" ? "Español" : "English") : "Idle";
  $("status").classList.toggle("live", on);
}

async function startCall() {
  speechSynthesis?.cancel?.();
  $("convo").innerHTML = "";
  const r = await backend.simStart("en");
  session = r.sessionId; lang = "en";
  setLive(true);
  addEvent("Call connected");
  for (const g of r.greeting) addMsg("agent", g.text, g.lang);
  renderSlots({});
  await speak(r.greeting.map((g) => g.text).join(" "), "en");
  $("input").focus();
  await refresh();
}

function endCall(reason = "Call ended") {
  if (!session) return;
  session = null;
  addEvent(reason);
  setLive(false);
  refresh();
}

async function say(text) {
  if (!session || busy || !text.trim()) return null;
  busy = true;
  addMsg("caller", text, detectLocal(text));
  try {
    const r = await backend.simTurn(session, text);
    for (const a of r.actions) {
      if (a.type === "language_switch") addEvent("Language switched → " + (r.lang === "es" ? "Español" : "English"), "sw");
      if (a.type === "emergency") addEvent("🚨 Emergency detected (" + a.kind + ") · on-call tech alerted by SMS", "em");
      if (a.type === "book") addEvent("✅ Booked · " + a.code + " · SMS sent to contractor", "ok");
      if (a.type === "handoff") addEvent("👤 Handoff to a person requested", "sw");
    }
    lang = r.lang;
    addMsg("agent", r.reply, r.lang);
    renderSlots(r.slots);
    setLive(true);
    $("convo").lastChild.dataset.stage = r.stage;
    await refresh();
    await speak(r.reply, r.lang);
    if (r.ended) endCall("Call ended by Contesta");
    return r;
  } catch (e) {
    addEvent("Error: " + e.message, "em");
    return null;
  } finally {
    busy = false;
  }
}

// Only used to label the caller bubble before the server answers.
function detectLocal(text) {
  return /[ñ¿¡áéíóú]|\b(hola|necesito|tengo|mi|se|por|favor|gracias|mañana|tarde|calle|sí|si|llamo|aire|agua|es)\b/i.test(text) ? "es" : "en";
}

const SCENARIOS = {
  english: ["Hi, my water heater is leaking in the garage", "Maria Lopez", "Yes, use this number: 407 555 0134", "1234 Oak Street, Kissimmee", "Tomorrow morning works"],
  spanish: ["Hola, se rompió una tubería y se está inundando la cocina", "Me llamo José Ramírez", "Mi número es 321 555 0188", "Calle Palma 220, St. Cloud"],
  switch: ["Hi, my AC stopped working and it's really hot", "Carlos Mendez", "¿Podemos hablar en español?", "Es el 689 555 0142", "2100 Pine Lane, Saint Cloud", "Mañana por la tarde"],
  busy: ["Hi, I need someone to look at a breaker that keeps tripping", "Dana Price", "407 555 0177", "88 Lakeshore Drive, St. Cloud", "Tomorrow morning please"],
};

async function runScenario(name) {
  if (running) return;
  running = true;
  document.querySelectorAll(".chip").forEach((b) => (b.disabled = true));
  const voice = $("voiceToggle").checked;
  try {
    if (name === "busy") {
      // Make sure tomorrow morning is already taken by another customer first.
      const pre = await backend.simStart("en");
      for (const t of SCENARIOS.english) await backend.simTurn(pre.sessionId, t);
      let st = { stage: "confirm" };
      for (let i = 0; i < 3 && ["offer", "confirm"].includes(st.stage); i++) st = await backend.simTurn(pre.sessionId, "yes");
    }
    if (session) endCall("Call ended");
    await startCall();
    let last = null;
    for (const t of SCENARIOS[name]) { await pause(voice ? 300 : 500); last = await say(t); if (!session) break; }
    for (let i = 0; i < 3 && session && last && ["offer", "confirm"].includes(last.stage); i++) { await pause(500); last = await say(last.lang === "es" ? "Sí, perfecto" : "Yes, that works"); }
    if (session && last?.stage === "done") { await pause(500); await say(last.lang === "es" ? "No, eso es todo. Gracias" : "No, that's all. Thanks"); }
  } finally {
    running = false;
    document.querySelectorAll(".chip").forEach((b) => (b.disabled = false));
    document.body.dataset.scenarioDone = name;
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $("micBtn").title = "Speech recognition isn't available in this browser; type instead."; $("micBtn").disabled = true; return; }
  $("micBtn").addEventListener("click", () => {
    if (!session) return;
    if (recognition) { recognition.stop(); return; }
    recognition = new SR();
    const pick = $("micLang").value;
    recognition.lang = pick === "auto" ? (lang === "es" ? "es-US" : "en-US") : pick;
    recognition.interimResults = false;
    recognition.onresult = (e) => { const t = e.results[0][0].transcript; say(t); };
    recognition.onend = () => { recognition = null; $("micBtn").classList.remove("rec"); };
    recognition.onerror = () => { recognition = null; $("micBtn").classList.remove("rec"); };
    $("micBtn").classList.add("rec");
    speechSynthesis?.cancel?.();
    recognition.start();
  });
}

async function main() {
  backend = await pickBackend();
  $("convo").innerHTML = '<p class="empty">Press <b>Start call</b> and talk to Contesta like a customer would, or try a quick demo above.</p>';
  renderSlots({});
  $("startBtn").onclick = startCall;
  $("hangBtn").onclick = () => endCall("You hung up");
  $("composer").onsubmit = (e) => { e.preventDefault(); const v = $("input").value; $("input").value = ""; say(v); };
  document.querySelectorAll(".chip").forEach((b) => (b.onclick = () => runScenario(b.dataset.scenario)));
  $("resetBtn").onclick = async () => { if (confirm("Clear demo jobs, calls and messages?")) { await backend.reset(); refresh(); } };
  setupMic();
  await refresh();
  if (backend instanceof ServerBackend) setInterval(refresh, 3000);
  const auto = new URLSearchParams(location.search).get("autoplay");
  if (auto && SCENARIOS[auto]) { $("voiceToggle").checked = false; runScenario(auto); }
  document.body.dataset.ready = "1";
}
main();
