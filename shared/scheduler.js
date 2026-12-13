// Scheduling helpers: local dates in the business time zone, service windows,
// and capacity / conflict checks. Pure functions so they run in Node and the browser.

export const WINDOWS = [
  { id: "morning", start: 8, end: 12 },
  { id: "afternoon", start: 12, end: 16 },
  { id: "evening", start: 16, end: 19 },
];

export function localParts(now, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short",
  });
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  const dows = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: p.year + "-" + p.month + "-" + p.day, hour: Number(p.hour) % 24, dow: dows[p.weekday] };
}

export function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dowOf(dateStr) {
  return new Date(dateStr + "T12:00:00Z").getUTCDay();
}

export function isOpenDay(dateStr, config) {
  return (config.openDays || [1, 2, 3, 4, 5, 6]).includes(dowOf(dateStr));
}

export function windowById(id) {
  return WINDOWS.find((w) => w.id === id);
}

// A window counts as past if it ends within the next hour.
export function isPast(slot, now, config) {
  const lp = localParts(now, config.timeZone);
  if (slot.date < lp.date) return true;
  if (slot.date > lp.date) return false;
  const w = windowById(slot.window);
  return !w || lp.hour >= w.end - 1;
}

export function bookedCount(jobs, slot) {
  return jobs.filter((j) => j.status !== "cancelled" && !j.emergency && j.date === slot.date && j.window === slot.window).length;
}

export function isAvailable(jobs, slot, now, config) {
  if (!slot || !slot.date || !windowById(slot.window)) return false;
  if (!isOpenDay(slot.date, config)) return false;
  if (isPast(slot, now, config)) return false;
  return bookedCount(jobs, slot) < (config.crews || 1);
}

// Next available window at or after "from" (defaults to now). Searches 21 days.
export function nextAvailable(jobs, now, config, from) {
  const lp = localParts(now, config.timeZone);
  let date = from?.date && from.date > lp.date ? from.date : lp.date;
  let startIdx = from?.window && from.date === date ? Math.max(0, WINDOWS.findIndex((w) => w.id === from.window)) : 0;
  for (let i = 0; i < 21; i++) {
    for (let k = i === 0 ? startIdx : 0; k < WINDOWS.length; k++) {
      const slot = { date, window: WINDOWS[k].id };
      if (isAvailable(jobs, slot, now, config)) return slot;
    }
    date = addDays(date, 1);
  }
  return null;
}

export function describeSlot(slot, lang, now, config, phrases) {
  if (!slot) return "";
  const lp = localParts(now, config.timeZone);
  const win = phrases.windows[slot.window] || "";
  if (slot.window === "asap") return win;
  const d = new Date(slot.date + "T12:00:00Z");
  const locale = lang === "es" ? "es-US" : "en-US";
  const dayName = d.toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
  const monthDay = lang === "es"
    ? d.getUTCDate() + " de " + d.toLocaleDateString(locale, { month: "long", timeZone: "UTC" })
    : d.toLocaleDateString(locale, { month: "long", day: "numeric", timeZone: "UTC" });
  let prefix = "";
  if (slot.date === lp.date) prefix = phrases.today + ", ";
  else if (slot.date === addDays(lp.date, 1)) prefix = phrases.tomorrow + ", ";
  return prefix + dayName + " " + monthDay + ", " + win;
}
