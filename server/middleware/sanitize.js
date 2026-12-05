const { MAX_TEXT_LENGTH, SUPPORTED_LANGUAGES } = require('../config');

/**
 * Strip control characters, HTML angle brackets, and collapse whitespace.
 */
function sanitizeText(value, maxLen = MAX_TEXT_LENGTH) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Sanitize leaderboard nicknames: allow letters, numbers, spaces, underscore, hyphen.
 */
function sanitizeNickname(value) {
  const cleaned = sanitizeText(value, 24)
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .trim();
  return cleaned || 'Rider';
}

function normalizeLanguage(lang) {
  if (SUPPORTED_LANGUAGES.includes(lang)) return lang;
  return 'en-IN';
}

function sanitizeNumber(value, { min = 1, max = 100, fallback = 1 } = {}) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

module.exports = {
  sanitizeText,
  sanitizeNickname,
  normalizeLanguage,
  sanitizeNumber
};
