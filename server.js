const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.get('/', (req,res)=>res.sendFile(path.join(__dirname,'index.html')));
app.get('/health', (req, res) => res.json({ ok: true, online: io.engine.clientsCount }));

const config = require('./config');
const PORT = config.port;
const MAX_LEN = config.maxMessageLength;
const RATE_MS = config.rateMinGapMs;
const RATE_BURST = config.rateBurst;
const RATE_WINDOW = config.rateWindowMs;

// --- PREMIUM / SCALE-UP (future, optional) -------------------------------
// One instance (free or paid) needs nothing here. If you ever run 2+
// instances, strangers on different instances must still find each other:
//   1. npm install @socket.io/redis-adapter redis
//   2. Set REDIS_URL in Render -> Environment
//   3. Uncomment the block below. No other code changes.
// if (config.redisUrl) {
//   const { createClient } = require('redis');
//   const { createAdapter } = require('@socket.io/redis-adapter');
//   const pub = createClient({ url: config.redisUrl });
//   const sub = pub.duplicate();
//   Promise.all([pub.connect(), sub.connect()]).then(() => io.adapter(createAdapter(pub, sub)));
// }
// Note: the waiting queues below are in-memory per instance; with the Redis
// adapter, move queue/partner matching to Redis lists as the next step.
// -------------------------------------------------------------------------

// Waiting queues by scope: 'bd' (Bangladesh only) and 'world' (Anywhere on Earth).
// A 'world' seeker can match anyone; a 'bd' seeker matches 'bd' first and,
// after a short wait, may be offered a 'world' stranger only if they switch.
const queues = { bd: [], world: [] };
const partner = new Map();      // socket.id -> partner socket.id

function onlineCount() {
  io.emit('online', io.engine.clientsCount);
}

function cleanInterests(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(x => typeof x === 'string')
    .map(x => x.trim().toLowerCase().slice(0, 24))
    .filter(Boolean)
    .slice(0, 8);
}

function sharedInterests(a, b) {
  const set = new Set(b || []);
  return (a || []).filter(x => set.has(x));
}

function removeFromQueues(socket) {
  for (const key of Object.keys(queues)) {
    queues[key] = queues[key].filter(s => s.id !== socket.id);
  }
}

function pair(a, b) {
  removeFromQueues(a);
  removeFromQueues(b);
  partner.set(a.id, b.id);
  partner.set(b.id, a.id);
  const shared = sharedInterests(a.data.interests, b.data.interests);
  a.emit('paired', { shared });
  b.emit('paired', { shared });
}

function unpair(socket, notifyPartner, reason) {
  const pid = partner.get(socket.id);
  if (pid) {
    partner.delete(socket.id);
    partner.delete(pid);
    if (notifyPartner) {
      const p = io.sockets.sockets.get(pid);
      if (p) p.emit('stranger-left', { reason: reason || 'left' });
    }
  }
  removeFromQueues(socket);
}

// Pick the best waiting partner for `socket`:
// same-scope queue first, preferring someone who shares an interest;
// a worldwide seeker may also take from the Bangladesh queue.
function findPartner(socket) {
  const scope = socket.data.scope === 'bd' ? 'bd' : 'world';
  const pools = scope === 'bd' ? [queues.bd] : [queues.world, queues.bd];
  for (const pool of pools) {
    const alive = pool.filter(s => s.id !== socket.id && s.connected && !partner.has(s.id));
    if (!alive.length) continue;
    const withShared = alive.find(s => sharedInterests(socket.data.interests, s.data.interests).length);
    return withShared || alive[0];
  }
  return null;
}

io.on('connection', (socket) => {
  onlineCount();
  socket.data.msgTimes = [];
  socket.data.scope = 'world';
  socket.data.interests = [];

  socket.on('find', (opts) => {
    const o = (opts && typeof opts === 'object') ? opts : {};
    socket.data.scope = o.scope === 'bd' ? 'bd' : 'world';
    socket.data.interests = cleanInterests(o.interests);
    unpair(socket, true, 'next');
    const other = findPartner(socket);
    if (other) {
      pair(socket, other);
    } else {
      removeFromQueues(socket);
      queues[socket.data.scope].push(socket);
      socket.emit('waiting', { scope: socket.data.scope });
    }
  });

  socket.on('cancel-find', () => removeFromQueues(socket));

  socket.on('message', (payload) => {
    // Accepts { id, text, replyTo: { id, text, mine } } or a plain string.
    const p = typeof payload === 'string' ? { text: payload } : (payload || {});
    if (typeof p.text !== 'string') return;
    const text = p.text.trim().slice(0, MAX_LEN);
    if (!text) return;
    const id = typeof p.id === 'string' ? p.id.slice(0, 64) : null;
    let replyTo = null;
    if (p.replyTo && typeof p.replyTo.text === 'string' && p.replyTo.text.trim()) {
      replyTo = {
        id: typeof p.replyTo.id === 'string' ? p.replyTo.id.slice(0, 64) : null,
        text: p.replyTo.text.trim().slice(0, 140),
        mine: !!p.replyTo.mine,
      };
    }
    const now = Date.now();
    socket.data.msgTimes = socket.data.msgTimes.filter(t => now - t < RATE_WINDOW);
    if (socket.data.msgTimes.length >= RATE_BURST ||
        (socket.data.msgTimes.length && now - socket.data.msgTimes[socket.data.msgTimes.length - 1] < RATE_MS)) {
      socket.emit('slow-down');
      return;
    }
    socket.data.msgTimes.push(now);
    const pid = partner.get(socket.id);
    if (!pid) return;
    const peer = io.sockets.sockets.get(pid);
    if (peer) {
      peer.emit('message', { id, text, replyTo });
      if (id) socket.emit('delivered', { id });
    }
  });

  // Relay message reactions and seen ticks between paired strangers.
  const relay = (event, sanitize) => (data) => {
    const pid = partner.get(socket.id);
    if (!pid) return;
    const peer = io.sockets.sockets.get(pid);
    if (peer) peer.emit(event, sanitize(data || {}));
  };
  socket.on('reaction', relay('reaction', d => ({
    id: typeof d.id === 'string' ? d.id.slice(0, 64) : null,
    emoji: typeof d.emoji === 'string' && d.emoji.length <= 8 ? d.emoji : null,
  })));
  socket.on('seen', relay('seen', d => ({
    id: typeof d.id === 'string' ? d.id.slice(0, 64) : null,
  })));

  socket.on('typing', (isTyping) => {
    const pid = partner.get(socket.id);
    if (!pid) return;
    const p = io.sockets.sockets.get(pid);
    if (p) p.emit('typing', !!isTyping);
  });

  socket.on('end', () => unpair(socket, true, 'ended'));
  socket.on('report', () => unpair(socket, true, 'reported'));
  socket.on('block', () => unpair(socket, true, 'blocked'));

  socket.on('disconnect', () => {
    unpair(socket, true, 'disconnected');
    onlineCount();
  });
});

server.listen(PORT, () => console.log('StrangerBond running on port ' + PORT));
