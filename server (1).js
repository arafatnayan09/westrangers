const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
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

const queues = { bd: [], world: [] };
const partner = new Map();          // socket.id -> partner socket.id
const reportCounts = {};            // reason -> count (in-memory)
const REPORT_REASONS = ['Spam, ads or selling', 'Bot or AI', 'Abuse or harassment',
  'Underage or unsafe', 'Sexual content', 'Other'];
const codeToSocket = new Map();     // friend code -> socket.id (online now)
const lastPair = new Map();         // socket.id -> { pid, expires, wanted:Set }
const pairStats = new Map();        // "idA|idB" -> { counts:Map, offered, accepted:Set }
const pendingResume = new Map();    // session -> { oldId, pid, timer }
const TALK_AGAIN_MS = 60000;
const RESUME_GRACE_MS = 25000;

function onlineCount() { io.emit('online', io.engine.clientsCount); }

function cleanInterests(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(x => typeof x === 'string')
    .map(x => x.trim().toLowerCase().slice(0, 24)).filter(Boolean).slice(0, 6);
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
function inQueue(socket) {
  return queues.bd.some(s => s.id === socket.id) || queues.world.some(s => s.id === socket.id);
}
function statsKey(a, b) { return [a, b].sort().join('|'); }

function pair(a, b, again) {
  removeFromQueues(a); removeFromQueues(b);
  partner.set(a.id, b.id); partner.set(b.id, a.id);
  lastPair.delete(a.id); lastPair.delete(b.id);
  pairStats.set(statsKey(a.id, b.id), { counts: new Map(), offered: false, accepted: new Set() });
  const shared = sharedInterests(a.data.interests, b.data.interests);
  a.emit('paired', { shared, again: !!again });
  b.emit('paired', { shared, again: !!again });
}

function rememberLastPair(aId, bId) {
  const wanted = new Set();
  const entry = { expires: Date.now() + TALK_AGAIN_MS, wanted };
  lastPair.set(aId, { pid: bId, ...entry });
  lastPair.set(bId, { pid: aId, ...entry });
  // Share the same wanted-set object so both taps land in one place.
  lastPair.get(aId).wanted = wanted;
  lastPair.get(bId).wanted = wanted;
}

function unpair(socket, notifyPartner, reason) {
  const pid = partner.get(socket.id);
  if (pid) {
    partner.delete(socket.id); partner.delete(pid);
    pairStats.delete(statsKey(socket.id, pid));
    if (['ended', 'next', 'left'].includes(reason)) rememberLastPair(socket.id, pid);
    if (notifyPartner) {
      const p = io.sockets.sockets.get(pid);
      if (p) p.emit('stranger-left', { reason: reason || 'left' });
    }
  }
  removeFromQueues(socket);
}

function findPartner(socket) {
  const scope = socket.data.scope === 'bd' ? 'bd' : 'world';
  const pools = scope === 'bd' ? [queues.bd] : [queues.world, queues.bd];
  for (const pool of pools) {
    const alive = pool.filter(s => s.id !== socket.id && s.connected && !partner.has(s.id) &&
      !(socket.data.blocked && socket.data.blocked.has(s.id)) &&
      !(s.data.blocked && s.data.blocked.has(socket.id)));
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
  socket.data.blocked = new Set();
  socket.data.code = null;
  socket.data.session = null;

  socket.on('identify', (data) => {
    const d = (data && typeof data === 'object') ? data : {};
    const code = typeof d.code === 'string' ? d.code.trim().toUpperCase().slice(0, 24) : '';
    const session = typeof d.session === 'string' ? d.session.slice(0, 64) : '';
    if (code) { socket.data.code = code; codeToSocket.set(code, socket.id); }
    socket.data.session = session || null;
    let resumed = false;
    if (session && pendingResume.has(session)) {
      const pending = pendingResume.get(session);
      clearTimeout(pending.timer);
      pendingResume.delete(session);
      const peer = io.sockets.sockets.get(pending.pid);
      if (peer && partner.get(pending.pid) === pending.oldId) {
        partner.delete(pending.oldId);
        partner.set(socket.id, pending.pid);
        partner.set(pending.pid, socket.id);
        const st = pairStats.get(statsKey(pending.oldId, pending.pid));
        if (st) {
          pairStats.delete(statsKey(pending.oldId, pending.pid));
          if (st.counts.has(pending.oldId)) {
            st.counts.set(socket.id, st.counts.get(pending.oldId));
            st.counts.delete(pending.oldId);
          }
          pairStats.set(statsKey(socket.id, pending.pid), st);
        }
        resumed = true;
        peer.emit('partner-back');
      }
    }
    socket.emit('identified', { resumed });
  });

  socket.on('find', (opts) => {
    const o = (opts && typeof opts === 'object') ? opts : {};
    socket.data.scope = o.scope === 'bd' ? 'bd' : 'world';
    socket.data.interests = cleanInterests(o.interests);
    unpair(socket, true, 'next');
    const other = findPartner(socket);
    if (other) pair(socket, other);
    else {
      removeFromQueues(socket);
      queues[socket.data.scope].push(socket);
      socket.emit('waiting', { scope: socket.data.scope });
    }
  });

  socket.on('cancel-find', () => removeFromQueues(socket));

  // --- Talk again: both must tap within 60s of the chat ending ---
  socket.on('talk-again', () => {
    const entry = lastPair.get(socket.id);
    if (!entry || entry.expires < Date.now() || partner.has(socket.id)) {
      socket.emit('talk-again-result', { ok: false, reason: 'expired' });
      return;
    }
    const peer = io.sockets.sockets.get(entry.pid);
    if (!peer || !peer.connected || partner.has(entry.pid)) {
      socket.emit('talk-again-result', { ok: false, reason: 'unavailable' });
      return;
    }
    entry.wanted.add(socket.id);
    if (entry.wanted.has(entry.pid)) {
      pair(socket, peer, true);
    } else {
      peer.emit('talk-again-request');
      socket.emit('talk-again-result', { ok: true, waiting: true });
    }
  });

  // --- Stay-in-touch friends ---
  socket.on('friend-accept', () => {
    const pid = partner.get(socket.id);
    if (!pid) return;
    const st = pairStats.get(statsKey(socket.id, pid));
    const peer = io.sockets.sockets.get(pid);
    if (!st || !peer) return;
    st.accepted.add(socket.id);
    if (st.accepted.has(pid)) {
      socket.emit('friend-confirmed', { code: peer.data.code || null });
      peer.emit('friend-confirmed', { code: socket.data.code || null });
    } else {
      peer.emit('friend-accept-request');
    }
  });
  socket.on('friend-decline', () => {
    const pid = partner.get(socket.id);
    const peer = pid && io.sockets.sockets.get(pid);
    if (peer) peer.emit('friend-declined');
  });

  socket.on('friend-invite', (data) => {
    const code = data && typeof data.code === 'string' ? data.code.trim().toUpperCase().slice(0, 24) : '';
    const targetId = codeToSocket.get(code);
    const target = targetId && io.sockets.sockets.get(targetId);
    if (!target || !target.connected || target.id === socket.id) {
      socket.emit('friend-invite-result', { ok: false, reason: 'offline' });
      return;
    }
    if (partner.has(socket.id) || partner.has(target.id)) {
      socket.emit('friend-invite-result', { ok: false, reason: 'busy' });
      return;
    }
    target.emit('friend-invite', { from: socket.data.code || null });
    socket.emit('friend-invite-result', { ok: true });
  });
  socket.on('friend-invite-accept', (data) => {
    const code = data && typeof data.code === 'string' ? data.code.trim().toUpperCase().slice(0, 24) : '';
    const inviterId = codeToSocket.get(code);
    const inviter = inviterId && io.sockets.sockets.get(inviterId);
    if (!inviter || partner.has(socket.id) || partner.has(inviter.id)) {
      socket.emit('friend-invite-result', { ok: false, reason: 'unavailable' });
      return;
    }
    pair(socket, inviter, true);
  });
  socket.on('friend-invite-decline', (data) => {
    const code = data && typeof data.code === 'string' ? data.code.trim().toUpperCase().slice(0, 24) : '';
    const inviterId = codeToSocket.get(code);
    const inviter = inviterId && io.sockets.sockets.get(inviterId);
    if (inviter) inviter.emit('friend-invite-declined');
  });

  socket.on('message', (payload) => {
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
      const st = pairStats.get(statsKey(socket.id, pid));
      if (st && !st.offered) {
        st.counts.set(socket.id, (st.counts.get(socket.id) || 0) + 1);
        if ((st.counts.get(socket.id) || 0) >= 10 && (st.counts.get(pid) || 0) >= 10) {
          st.offered = true;
          socket.emit('friend-offer');
          peer.emit('friend-offer');
        }
      }
    }
  });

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

  const rememberBlock = () => {
    const pid = partner.get(socket.id);
    if (!pid) return;
    socket.data.blocked.add(pid);
    const peer = io.sockets.sockets.get(pid);
    if (peer && peer.data.blocked) peer.data.blocked.add(socket.id);
  };
  socket.on('end', () => unpair(socket, true, 'ended'));
  socket.on('report', (data) => {
    const d = (data && typeof data === 'object') ? data : {};
    const reason = REPORT_REASONS.includes(d.reason) ? d.reason : 'Other';
    const note = typeof d.note === 'string' ? d.note.trim().slice(0, 300) : '';
    reportCounts[reason] = (reportCounts[reason] || 0) + 1;
    console.log('[report]', reason, '| total for reason:', reportCounts[reason],
      note ? '| note: ' + note : '');
    rememberBlock();
    unpair(socket, true, 'reported');
  });
  socket.on('block', () => { rememberBlock(); unpair(socket, true, 'blocked'); });

  socket.on('disconnect', () => {
    removeFromQueues(socket);
    if (socket.data.code && codeToSocket.get(socket.data.code) === socket.id) {
      codeToSocket.delete(socket.data.code);
    }
    const pid = partner.get(socket.id);
    if (pid && socket.data.session) {
      // Grace window: chat stays alive while they reconnect.
      const peer = io.sockets.sockets.get(pid);
      if (peer) peer.emit('partner-away');
      const timer = setTimeout(() => {
        pendingResume.delete(socket.data.session);
        if (partner.get(pid) === socket.id) {
          partner.delete(pid); partner.delete(socket.id);
          pairStats.delete(statsKey(socket.id, pid));
          const p = io.sockets.sockets.get(pid);
          if (p) p.emit('stranger-left', { reason: 'disconnected' });
        }
      }, RESUME_GRACE_MS);
      pendingResume.set(socket.data.session, { oldId: socket.id, pid, timer });
    } else if (pid) {
      unpair(socket, true, 'disconnected');
    }
    onlineCount();
  });
});

server.listen(PORT, () => console.log('StrangerBond running on port ' + PORT));
