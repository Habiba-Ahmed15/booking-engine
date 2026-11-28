const path = require('path');
const express = require('express');
const db = require('./src/database');
const { getAvailableSlots } = require('./src/services/availability');
const {
  createBooking,
  getBookingByReference,
  cancelBooking,
} = require('./src/services/booking');

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.get('/api/services', (req, res) => {
  const services = db
    .prepare('SELECT id, name, description, duration_minutes, price FROM services WHERE is_active = 1')
    .all();
  res.json(services);
});

app.get('/api/providers', (req, res) => {
  if (req.query.serviceId === undefined) {
    const providers = db.prepare('SELECT id, name FROM providers WHERE is_active = 1').all();
    return res.json(providers);
  }

  const rawServiceId = String(req.query.serviceId);
  const serviceId = Number(rawServiceId);
  if (!/^\d+$/.test(rawServiceId) || !Number.isInteger(serviceId) || serviceId <= 0) {
    return res.status(400).json({ error: 'serviceId must be a positive integer' });
  }

  const providers = db
    .prepare(
      `SELECT p.id, p.name FROM providers p
       JOIN provider_services ps ON ps.provider_id = p.id
       WHERE p.is_active = 1 AND ps.service_id = ?`
    )
    .all(serviceId);
  res.json(providers);
});

app.get('/api/availability', (req, res) => {
  const result = getAvailableSlots(
    Number(req.query.providerId),
    Number(req.query.serviceId),
    req.query.date
  );
  if (!result.ok) return res.status(result.status).json({ error: result.message });
  res.json(result.data);
});

app.post('/api/bookings', (req, res) => {
  const { customerName, customerEmail, providerId, serviceId, startAt } = req.body || {};
  const result = createBooking({
    customerName,
    customerEmail,
    providerId: Number(providerId),
    serviceId: Number(serviceId),
    startAt,
  });
  if (!result.ok) return res.status(result.status).json({ error: result.message });
  res.status(result.status).json(result.data);
});

app.get('/api/bookings/:reference', (req, res) => {
  const result = getBookingByReference(req.params.reference);
  if (!result.ok) return res.status(result.status).json({ error: result.message });
  res.status(result.status).json(result.data);
});

app.post('/api/bookings/:reference/cancel', (req, res) => {
  const result = cancelBooking(req.params.reference);
  if (!result.ok) return res.status(result.status).json({ error: result.message });
  res.status(result.status).json(result.data);
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});