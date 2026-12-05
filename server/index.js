const path = require('path');
const express = require('express');
const { PORT, USING_DEFAULT_ADMIN_PASSWORD } = require('./config');
const { UPLOADS_DIR } = require('./db');
const apiRouter = require('./routes/api');

const app = express();
app.set('trust proxy', true);

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// JSON body parser (allows up to ~6MB to accommodate 4MB base64-encoded photo)
app.use(express.json({ limit: '6mb' }));

// API routes
app.use('/api', apiRouter);

// Serve uploaded issue photos safely
app.use('/uploads', express.static(UPLOADS_DIR));

// Serve static frontend
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.use(express.static(PUBLIC_DIR));

// Dedicated /admin route
app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// Fallback for main app routes
app.get('/', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Handle JSON parse / payload errors cleanly
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large. Images must be 4 MB or smaller.' });
  }
  if (err instanceof SyntaxError && err.status === 400) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  console.error('Unhandled server error:', err);
  return res.status(500).json({ error: 'Internal server error.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Metro Mitra server running on http://localhost:${PORT}`);
    if (USING_DEFAULT_ADMIN_PASSWORD) {
      console.log('Notice: ADMIN_PASSWORD not set in env; using default prototype password "metromitra-admin".');
    }
  });
}

module.exports = app;
