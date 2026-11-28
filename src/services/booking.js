const crypto = require('crypto');
const db = require('../database');
const { CLINIC_TIMEZONE, weekdayOf, localToUtcMs, overlaps } = require('../utils/time');

function fail(status, message) {
  return { ok: false, status, message };
}

function generateReference() {
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `BK-${Date.now().toString(36).toUpperCase()}-${randomPart}`;
}

function getDateStrInTimeZone(utcMs, timeZone = CLINIC_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcMs));
  const p = {};
  for (const part of parts) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day}`;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function findOrCreateCustomer(customerName, customerEmail) {
  const cleanName = customerName.trim();
  const cleanEmail = customerEmail.trim().toLowerCase();

  const existing = db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    if (existing.name !== cleanName) {
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(cleanName, existing.id);
    }
    return existing.id;
  }

  const info = db
    .prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(cleanName, cleanEmail, 'guest_booking', 'customer');

  return Number(info.lastInsertRowid);
}

function createBooking({ customerName, customerEmail, providerId, serviceId, startAt }, nowMs = Date.now()) {
  if (typeof customerName !== 'string' || customerName.trim().length < 2) {
    return fail(400, 'يرجى إدخال الاسم بالكامل (حرفين على الأقل)');
  }

  if (!isValidEmail(customerEmail)) {
    return fail(400, 'يرجى إدخال بريد إلكتروني صحيح');
  }

  if (!Number.isInteger(providerId) || providerId <= 0 || !Number.isInteger(serviceId) || serviceId <= 0) {
    return fail(400, 'بيانات الطبيب أو الخدمة غير صحيحة');
  }

  if (typeof startAt !== 'string' || startAt.trim() === '') {
    return fail(400, 'يرجى اختيار ميعاد صحيح');
  }

  const parsedStart = Date.parse(startAt);
  if (Number.isNaN(parsedStart)) {
    return fail(400, 'صيغة الوقت غير صحيحة');
  }

  if (parsedStart <= nowMs) {
    return fail(409, 'لا يمكن حجز ميعاد في الماضي');
  }

  const service = db
    .prepare('SELECT id, name, duration_minutes, price FROM services WHERE id = ? AND is_active = 1')
    .get(serviceId);
  if (!service) {
    return fail(404, 'الخدمة غير موجودة أو غير متاحة حالياً');
  }

  const provider = db
    .prepare('SELECT id, name FROM providers WHERE id = ? AND is_active = 1')
    .get(providerId);
  if (!provider) {
    return fail(404, 'الطبيب غير موجود أو غير متاح حالياً');
  }

  const offers = db
    .prepare('SELECT 1 FROM provider_services WHERE provider_id = ? AND service_id = ?')
    .get(providerId, serviceId);
  if (!offers) {
    return fail(400, 'هذا الطبيب لا يقدم الخدمة المختارة');
  }

  const localDate = getDateStrInTimeZone(parsedStart, CLINIC_TIMEZONE);
  const hours = db
    .prepare(
      'SELECT start_time, end_time FROM working_hours WHERE provider_id = ? AND weekday = ? ORDER BY start_time'
    )
    .all(providerId, weekdayOf(localDate));

  const durationMs = service.duration_minutes * 60000;
  const parsedEnd = parsedStart + durationMs;

  const insideWorkingHours = hours.some((h) => {
    const winStart = localToUtcMs(localDate, h.start_time, CLINIC_TIMEZONE);
    const winEnd = localToUtcMs(localDate, h.end_time, CLINIC_TIMEZONE);
    return parsedStart >= winStart && parsedEnd <= winEnd;
  });

  if (!insideWorkingHours) {
    return fail(409, 'الميعاد المطلوب خارج ساعات عمل الطبيب');
  }

  const startIso = new Date(parsedStart).toISOString();
  const endIso = new Date(parsedEnd).toISOString();
  const reference = generateReference();

  db.exec('BEGIN IMMEDIATE');
  try {
    const existingBookings = db
      .prepare(
        `SELECT start_at, end_at FROM bookings
         WHERE provider_id = ? AND status = 'confirmed' AND start_at < ? AND end_at > ?`
      )
      .all(providerId, endIso, startIso);

    const hasBookingConflict = existingBookings.some((b) =>
      overlaps(parsedStart, parsedEnd, Date.parse(b.start_at), Date.parse(b.end_at))
    );

    if (hasBookingConflict) {
      db.exec('ROLLBACK');
      return fail(409, 'عذراً، هذا الميعاد تم حجزه للتو. يرجى اختيار ميعاد آخر');
    }

    const timeOffRows = db
      .prepare(
        `SELECT start_at, end_at FROM time_off
         WHERE (provider_id = ? OR provider_id IS NULL) AND start_at < ? AND end_at > ?`
      )
      .all(providerId, endIso, startIso);

    const hasTimeOffConflict = timeOffRows.some((t) =>
      overlaps(parsedStart, parsedEnd, Date.parse(t.start_at), Date.parse(t.end_at))
    );

    if (hasTimeOffConflict) {
      db.exec('ROLLBACK');
      return fail(409, 'الميعاد المطلوب يقع ضمن فترة إجازة للطبيب أو العيادة');
    }

    const customerId = findOrCreateCustomer(customerName, customerEmail);

    const info = db
      .prepare(
        `INSERT INTO bookings (reference, customer_id, provider_id, service_id, start_at, end_at, status)
         VALUES (?, ?, ?, ?, ?, ?, 'confirmed')`
      )
      .run(reference, customerId, providerId, serviceId, startIso, endIso);

    db.exec('COMMIT');

    const booking = db
      .prepare(
        `SELECT
           b.id,
           b.reference,
           b.status,
           b.start_at,
           b.end_at,
           b.created_at,
           u.name AS customer_name,
           u.email AS customer_email,
           p.name AS provider_name,
           s.name AS service_name,
           s.duration_minutes,
           s.price
         FROM bookings b
         JOIN users u ON u.id = b.customer_id
         JOIN providers p ON p.id = b.provider_id
         JOIN services s ON s.id = b.service_id
         WHERE b.id = ?`
      )
      .get(info.lastInsertRowid);

    return { ok: true, status: 201, data: booking };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_) {
      // ignore rollback error
    }
    if (err && typeof err.message === 'string' && err.message.includes('UNIQUE')) {
      return fail(409, 'عذراً، حدث تعارض في الحجز، يرجى المحاولة مرة أخرى');
    }
    throw err;
  }
}

function getBookingByReference(reference) {
  if (typeof reference !== 'string' || reference.trim() === '') {
    return fail(400, 'يرجى إدخال الرقم المرجعي للحجز');
  }

  const booking = db
    .prepare(
      `SELECT
         b.id,
         b.reference,
         b.status,
         b.start_at,
         b.end_at,
         b.created_at,
         u.name AS customer_name,
         u.email AS customer_email,
         p.name AS provider_name,
         s.name AS service_name,
         s.duration_minutes,
         s.price
       FROM bookings b
       JOIN users u ON u.id = b.customer_id
       JOIN providers p ON p.id = b.provider_id
       JOIN services s ON s.id = b.service_id
       WHERE b.reference = ?`
    )
    .get(reference.trim().toUpperCase());

  if (!booking) {
    return fail(404, 'لم يتم العثور على حجز بهذا الرقم المرجعي');
  }

  return { ok: true, status: 200, data: booking };
}

function cancelBooking(reference, nowMs = Date.now()) {
  if (typeof reference !== 'string' || reference.trim() === '') {
    return fail(400, 'يرجى إدخال الرقم المرجعي للحجز');
  }

  const normalizedRef = reference.trim().toUpperCase();
  const booking = db
    .prepare('SELECT id, reference, status, start_at FROM bookings WHERE reference = ?')
    .get(normalizedRef);

  if (!booking) {
    return fail(404, 'لم يتم العثور على حجز بهذا الرقم المرجعي');
  }

  if (booking.status === 'cancelled') {
    return fail(409, 'هذا الحجز ملغي بالفعل');
  }

  if (booking.status !== 'confirmed') {
    return fail(409, `لا يمكن إلغاء حجز حالته (${booking.status})`);
  }

  if (Date.parse(booking.start_at) <= nowMs) {
    return fail(409, 'لا يمكن إلغاء ميعاد بدأ بالفعل أو انتهى');
  }

  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(booking.id);

  return getBookingByReference(normalizedRef);
}

module.exports = {
  createBooking,
  getBookingByReference,
  cancelBooking,
};