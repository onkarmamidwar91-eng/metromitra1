require('dotenv').config();

const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

module.exports = {
  PORT: Number(process.env.PORT) || 8080,
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
  GEMINI_TIMEOUT_MS: 8000,
  GOOGLE_MAPS_API_KEY: (process.env.GOOGLE_MAPS_API_KEY || '').trim(),
  NTFY_TOPIC: (process.env.NTFY_TOPIC || '').trim(),
  ADMIN_PASSWORD: (process.env.ADMIN_PASSWORD || 'metromitra-admin').trim(),
  USING_DEFAULT_ADMIN_PASSWORD: !process.env.ADMIN_PASSWORD,
  MAX_TEXT_LENGTH: 600,
  MAX_IMAGE_BYTES: 4 * 1024 * 1024, // 4 MB limit
  DATA_DIR,
  SLA_HOURS: {
    high: 4,
    medium: 24,
    low: 72
  },
  SUPPORTED_LANGUAGES: ['en-IN', 'hi-IN', 'mr-IN'],
  ISSUE_CATEGORIES: [
    'Broken bench',
    'Dirty platform',
    'Escalator or lift out of order',
    'Staff behaviour',
    'Overcrowding'
  ]
};
