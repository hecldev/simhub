// Local development server: `npm run dev`.
//
// Starts SimHub with a known administrator (admin@simhub.local / admin123)
// so the test scripts can sign in. Never use this for a real deployment:
// those provision their first administrator with first-time setup or their
// own SIMHUB_ADMIN_EMAIL / SIMHUB_ADMIN_PASSWORD.

process.env.SIMHUB_ADMIN_EMAIL = process.env.SIMHUB_ADMIN_EMAIL || 'admin@simhub.local';
process.env.SIMHUB_ADMIN_PASSWORD = process.env.SIMHUB_ADMIN_PASSWORD || 'admin123';
process.env.SIMHUB_ADMIN_NAME = process.env.SIMHUB_ADMIN_NAME || 'Administrator';

require('../server.js');
