const db = require('../database');
const {
  CLINIC_TIMEZONE,
  isValidDateString,
  weekdayOf,
  localToUtcMs,
  formatLocalTime,
  overlaps,
} = require('../utils/time');

const SLOT_STEP_MINUTES = 30;

function fail(status, message) {
  return { ok: false, status, message };
}

function getAvailableSlots(providerId, serviceId, date) {
  if (!Number.isInteger(providerId) || !Number.isInteger(serviceId)) {
    return fail(400, 'providerId and serviceId must be numbers');
  }
  if (!isValidDateString(date)) {
    return fail(400, 'date must be a real date in YYYY-MM-DD format');
  }

  const service = db
    .prepare('SELECT id, name, duration_minutes FROM services WHERE id = ? AND is_active = 1')
    .get(serviceId);
  if (!service) return fail(404, 'Service not found or inactive');

  const provider = db
    .prepare('SELECT id, name FROM providers WHERE id = ? AND is_active = 1')
    .get(providerId);
  if (!provider) return fail(404, 'Provider not found or inactive');

  const offers = db
    .prepare('SELECT 1 FROM provider_services WHERE provider_id = ? AND service_id = ?')
    .get(providerId, serviceId);
  if (!offers) return fail(400, 'This provider does not offer this service');

  const hours = db
    .prepare(
      'SELECT start_time, end_time FROM working_hours WHERE provider_id = ? AND weekday = ? ORDER BY start_time'
    )
    .all(providerId, weekdayOf(date));

  const result = {
    provider,
    service,
    date,
    timezone: CLINIC_TIMEZONE,
    slots: [],
  };

  if (hours.length === 0) return { ok: true, data: result };

  const windows = hours.map((h) => ({
    start: localToUtcMs(date, h.start_time),
    end: localToUtcMs(date, h.end_time),
  }));
  const rangeStart = Math.min(...windows.map((w) => w.start));
  const rangeEnd = Math.max(...windows.map((w) => w.end));

  const bookings = db
    .prepare(
      `SELECT start_at, end_at FROM bookings
       WHERE provider_id = ? AND status = 'confirmed' AND start_at < ? AND end_at > ?`
    )
    .all(providerId, new Date(rangeEnd).toISOString(), new Date(rangeStart).toISOString());

  const timeOff = db
    .prepare(
      `SELECT start_at, end_at FROM time_off
       WHERE (provider_id = ? OR provider_id IS NULL) AND start_at < ? AND end_at > ?`
    )
    .all(providerId, new Date(rangeEnd).toISOString(), new Date(rangeStart).toISOString());

  const busy = [...bookings, ...timeOff].map((row) => ({
    start: new Date(row.start_at).getTime(),
    end: new Date(row.end_at).getTime(),
  }));

  const durationMs = service.duration_minutes * 60000;
  const stepMs = SLOT_STEP_MINUTES * 60000;
  const now = Date.now();

  for (const w of windows) {
    for (let start = w.start; start + durationMs <= w.end; start += stepMs) {
      const end = start + durationMs;
      if (start <= now) continue;
      if (busy.some((b) => overlaps(start, end, b.start, b.end))) continue;
      result.slots.push({
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        label: formatLocalTime(start),
      });
    }
  }

  return { ok: true, data: result };
}

module.exports = { getAvailableSlots }; 