const pad = (n) => String(n).padStart(2, '0');

function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseHm(hm) {
  const [h, m] = String(hm || '04:00').split(':').map(Number);
  return { h: h || 0, m: m || 0 };
}

function dayDate(nowMs, changeover = '04:00') {
  const { h, m } = parseHm(changeover);
  return fmtDate(new Date(nowMs - (h * 60 + m) * 60000));
}

function dayStart(date, changeover = '04:00') {
  const { h, m } = parseHm(changeover);
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
}

function dayEnd(date, changeover = '04:00') {
  return dayStart(addDays(date, 1), changeover);
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function weekday(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function hhmm(nowMs) {
  const d = new Date(nowMs);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function monthOf(date) {
  return date.slice(0, 7);
}

function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
}

function prevMonth(date) {
  const [y, m] = date.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

const isValidDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isValidHm = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

module.exports = { dayDate, dayStart, dayEnd, addDays, dateRange, weekday, hhmm, monthOf, monthBounds, prevMonth, isValidDate, isValidHm };
