// All settings come from environment variables, so the SAME code runs on
// Render free tier today and on a paid/premium setup later — no rewrite.
// On Render: Dashboard -> your service -> Environment -> add variables.
module.exports = {
  // Render sets PORT automatically. Locally it falls back to 3000.
  port: process.env.PORT || 3000,

  // Chat limits (tune later from the dashboard, no code change)
  maxMessageLength: Number(process.env.MAX_MESSAGE_LENGTH || 500),
  rateMinGapMs: Number(process.env.RATE_MIN_GAP_MS || 350),
  rateBurst: Number(process.env.RATE_BURST || 8),
  rateWindowMs: Number(process.env.RATE_WINDOW_MS || 5000),

  // FUTURE / PREMIUM: when you scale to multiple server instances,
  // set REDIS_URL (e.g. from Upstash/Redis Cloud free or paid) and enable
  // the socket.io Redis adapter in server.js where marked. Until then
  // this stays empty and everything runs in one process, free.
  redisUrl: process.env.REDIS_URL || '',
};
