const CLINIC_TIMEZONE = 'Africa/Cairo';

function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

// 0 = Sunday ... 6 = Saturday
function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function getOffsetMinutes(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const p = {};
  for (const part of parts) p[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second)
  );
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

// Converts a clinic-local date + time (e.g. "2026-11-28", "09:00") to UTC milliseconds.
function localToUtcMs(dateStr, timeStr, timeZone = CLINIC_TIMEZONE) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, min] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const offset1 = getOffsetMinutes(guess, timeZone);
  let result = guess - offset1 * 60000;
  const offset2 = getOffsetMinutes(result, timeZone);
  if (offset2 !== offset1) result = guess - offset2 * 60000;
  return result;
}

function formatLocalTime(utcMs, timeZone = CLINIC_TIMEZONE) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(utcMs));
}

// Half-open intervals [start, end): back-to-back intervals do NOT overlap.
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

module.exports = {
  CLINIC_TIMEZONE,
  isValidDateString,
  weekdayOf,
  localToUtcMs,
  formatLocalTime,
  overlaps,
};