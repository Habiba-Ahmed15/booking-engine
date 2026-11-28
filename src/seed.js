const db = require('./database');

const insertUser = db.prepare(
  'INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)'
);
const insertService = db.prepare(
  'INSERT INTO services (name, description, duration_minutes, price) VALUES (?, ?, ?, ?)'
);
const insertProvider = db.prepare('INSERT INTO providers (name) VALUES (?)');
const linkProviderService = db.prepare(
  'INSERT INTO provider_services (provider_id, service_id) VALUES (?, ?)'
);
const insertHours = db.prepare(
  'INSERT INTO working_hours (provider_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)'
);

db.exec('BEGIN');
try {
  // Always ensure default sample customers exist
  insertUser.run(1, 'Habiba Ahmed', 'habiba@example.com', 'hashed_password_placeholder', 'customer');
  insertUser.run(2, 'Omar Khaled', 'omar@example.com', 'hashed_password_placeholder', 'customer');

  const serviceCount = db.prepare('SELECT COUNT(*) AS n FROM services').get().n;
  if (serviceCount === 0) {
    const checkup = insertService.run('General Checkup', 'Routine medical examination', 30, 300).lastInsertRowid;
    const consult = insertService.run('Consultation', 'Detailed consultation with the doctor', 60, 500).lastInsertRowid;
    const dental = insertService.run('Dental Cleaning', 'Teeth cleaning and polishing', 45, 400).lastInsertRowid;

    const drAhmed = insertProvider.run('Dr. Ahmed Hassan').lastInsertRowid;
    const drSara = insertProvider.run('Dr. Sara Mahmoud').lastInsertRowid;

    linkProviderService.run(drAhmed, checkup);
    linkProviderService.run(drAhmed, consult);
    linkProviderService.run(drSara, checkup);
    linkProviderService.run(drSara, dental);

    // weekday: 0 = Sunday ... 6 = Saturday (clinic is closed on Friday)
    const workingDays = [0, 1, 2, 3, 4, 6];
    for (const day of workingDays) {
      insertHours.run(drAhmed, day, '09:00', '17:00');
      insertHours.run(drSara, day, '10:00', '16:00');
    }
  }

  db.exec('COMMIT');
  console.log('Seed completed successfully.');
} catch (err) {
  db.exec('ROLLBACK');
  console.error('Seed failed:', err.message);
  process.exit(1);
}