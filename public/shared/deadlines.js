/** Deadline arithmetic. Rules come only from the verified situation record. */

export function parseIsoDate(value) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function formatFr(date) {
  if (!date) return "";
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

export function addDuration(start, duration) {
  const d = new Date(start.getTime());
  const n = Number(duration.n);
  if (!Number.isFinite(n)) return null;
  if (duration.unit === "day") d.setUTCDate(d.getUTCDate() + n);
  else if (duration.unit === "month") d.setUTCMonth(d.getUTCMonth() + n);
  else if (duration.unit === "year") d.setUTCFullYear(d.getUTCFullYear() + n);
  else return null;
  return d;
}

export function computeDeadline(rule, eventDate, today = new Date()) {
  const start = parseIsoDate(eventDate);
  if (!start || !rule) {
    return { ok: false, reason: "date_manquante" };
  }
  const end = addDuration(start, rule.duration);
  if (!end) return { ok: false, reason: "duree_inconnue" };
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const ms = end.getTime() - todayUtc.getTime();
  const daysLeft = Math.round(ms / 86400000);
  let urgency = "ok";
  if (daysLeft < 0) urgency = "depasse";
  else if (daysLeft <= 15) urgency = "urgent";
  else if (daysLeft <= 45) urgency = "proche";
  return {
    ok: true,
    label: rule.label,
    start: formatFr(start),
    end: formatFr(end),
    endIso: end.toISOString().slice(0, 10),
    daysLeft,
    urgency,
    source: rule.source,
  };
}

export function computeAll(rules, dates, today = new Date()) {
  return (rules || []).map((rule) => {
    const eventDate = dates?.[rule.from] || dates?.event || "";
    return { rule, result: computeDeadline(rule, eventDate, today) };
  });
}
