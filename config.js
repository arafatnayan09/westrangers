// All settings come from environment variables, so the SAME code runs on
// Render free tier today and on a paid/premium setup later — no rewrite.
// On Render: Dashboard -> your service -> Environment -> add variables.
module.exports = {
  port: process.env.PORT || 3000,

  // Admin panel password. IMPORTANT: set ADMIN_PASSWORD in Render
  // Environment settings to your own secret password. Until you do,
  // the default below is used — change it before sharing the site.
  adminPassword: process.env.ADMIN_PASSWORD || '', // fail-closed: no default password

  // Optional public support email shown on policy/feedback pages.
  // Leave unset to show 'Support email coming soon' + feedback form.
  supportEmail: process.env.SUPPORT_EMAIL || '',
  reportEmail: process.env.REPORT_EMAIL || process.env.SUPPORT_EMAIL || '',
  contactEmail: process.env.CONTACT_EMAIL || process.env.SUPPORT_EMAIL || '',

  maxMessageLength: Number(process.env.MAX_MESSAGE_LENGTH || 500),
  rateMinGapMs: Number(process.env.RATE_MIN_GAP_MS || 350),
  rateBurst: Number(process.env.RATE_BURST || 8),
  rateWindowMs: Number(process.env.RATE_WINDOW_MS || 5000),

  // FUTURE / PREMIUM: set REDIS_URL and enable the socket.io Redis
  // adapter in server.js where marked, to scale to multiple instances.
  redisUrl: process.env.REDIS_URL || '',

  // Permanent storage (free Neon/Supabase Postgres). Set DATABASE_URL
  // on Render; without it data.json file fallback is used.
  databaseUrl: process.env.DATABASE_URL || '',

  // Cloudflare Turnstile human check (free) — replaces the old maths
  // captcha. Set BOTH keys on Render to enable; until then matching
  // stays open behind per-IP rate limits (no maths question shown).
  turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
  turnstileSecret: process.env.TURNSTILE_SECRET_KEY || '',
  // Only trust X-Forwarded-For behind a known proxy (Render sets RENDER=true).
  trustProxy: process.env.TRUST_PROXY==='1' || process.env.RENDER==='true',
  allowedOrigins: (process.env.ALLOWED_ORIGINS||'https://westrangers.onrender.com').split(',').map(x=>x.trim()).filter(Boolean),
};
