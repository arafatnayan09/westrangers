// Strangerly — anonymous stranger text chat.
// Express + Socket.io. Runs free on Render; premium later = bigger
// instance / custom domain in Render settings, no code change.
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const config = require('./config');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/health', (req, res) => res.json({ ok: true, online: io.engine.clientsCount }));

const DATA_FILE = path.join(__dirname, 'data.json');
const DEFAULT_BANNED = ['fuck', 'bitch', 'bastard', 'motherfucker', 'chudi', 'magi', 'khanki', 'baler'];
const DEFAULT_ICEBREAKERS = [
  'Cha naki coffee?', 'Shesh kon cinema dekhcho?', 'Bristi valo lage naki rod?',
  'Pahare jaba naki somudre?', 'Biriyani naki khichuri?', 'Gaan shuno naki boi poro?',
  'Sokal e utha manush naki raat jaga?', 'Cat person naki dog person?',
  'Dhaka r jam e shobcheye biroktikor ki?', 'Ekta superpower pele ki niba?',
];
let store = {
  reports: [], bans: {}, strikes: {}, blocks: {},
  bannedWords: [...DEFAULT_BANNED], icebreakers: [...DEFAULT_ICEBREAKERS],
  notice: '', autoBanThreshold: 5,
  stats: { chats: 0, messages: 0, ratings: 0, ratingSum: 0 },
};
try {
  if (fs.existsSync(DATA_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    store = { ...store, ...loaded, stats: { ...store.stats, ...(loaded.stats || {}) } };
  }
} catch (e) { console.log('data.json load skipped:', e.message); }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 1)); } catch (e) {}
  }, 400);
}

const SELF_HARM = ['suicide', 'kill myself', 'end my life', 'self harm', 'self-harm',
  'ami morbo', 'more jabo', 'bachte chai na', 'attohotta', 'nijeke mere', 'আত্মহত্যা', 'মরে যাব', 'বাঁচতে চাই না'];
function cleanProfile(p) {
  p = p || {};
  const nick = String(p.nickname || '').trim().slice(0, 24) || ('stranger' + Math.floor(100 + Math.random() * 900));
  return {
    nickname: nick.replace(/[<>]/g, ''),
    avatar: String(p.avatar || '🦊').slice(0, 4),
    gender: ['boy', 'girl', 'other'].includes(p.gender) ? p.gender : 'other',
    looking: ['anyone', 'boy', 'girl'].includes(p.looking) ? p.looking : 'anyone',
    language: ['both', 'bangla', 'english'].includes(p.language) ? p.language : 'both',
  };
}
function bannedWordIn(text) {
  const low = ' ' + text.toLowerCase().replace(/[^a-z\u0980-\u09FF ]/g, ' ') + ' ';
  return store.bannedWords.find(w => w && low.includes(' ' + w.toLowerCase().trim() + ' ')) || null;
}
function isBanned(id) { return !!(id && store.bans[id]); }
function addStrike(id, why) {
  if (!id) return false;
  store.strikes[id] = (store.strikes[id] || 0) + 1;
  save();
  if (store.autoBanThreshold > 0 && store.strikes[id] >= store.autoBanThreshold && !store.bans[id]) {
    store.bans[id] = { at: Date.now(), reason: 'Auto-ban: repeated ' + why, auto: true };
    save();
    kickIdentity(id, 'You have been banned for repeated rule breaking.');
    return true;
  }
  return false;
}

const socketsByIdentity = new Map();
const watchers = new Map();
let queue = [];
const pairs = new Map();
const pairOf = new Map();
const pendingInvites = new Map();
const recentPairBlocks = new Set();

function onlineCount() { return io.engine.clientsCount; }
function broadcastOnline() { io.emit('online', onlineCount()); }
function publicSettings() { return { notice: store.notice, icebreakers: store.icebreakers }; }
function notifyWatchers(identity, online, profile) {
  const set = watchers.get(identity);
  if (set) set.forEach(s => s.emit('friend-presence', { identity, online, profile }));
}
function partnerOf(socket) {
  const pid = pairOf.get(socket.id);
  if (!pid) return null;
  const pair = pairs.get(pid);
  if (!pair) return null;
  return pair.members.find(m => m.id !== socket.id) || null;
}
function endPair(socket, reason) {
  const pid = pairOf.get(socket.id);
  if (!pid) return;
  const pair = pairs.get(pid);
  pairs.delete(pid);
  if (pair) pair.members.forEach(m => {
    pairOf.delete(m.id);
    if (m.id !== socket.id) m.emit('partner-left', { reason: reason || 'ended' });
  });
}
function kickIdentity(identity, msg) {
  const set = socketsByIdentity.get(identity);
  if (set) set.forEach(s => { endPair(s, 'banned'); s.emit('banned', { message: msg }); });
}
function compatible(a, b) {
  if (a.identity === b.identity) return false;
  if (a.scope === 'bd' && b.scope !== 'bd') return false;
  if (b.scope === 'bd' && a.scope !== 'bd') return false;
  const pa = a.profile, pb = b.profile;
  if (pa.looking !== 'anyone' && pa.looking !== pb.gender) return false;
  if (pb.looking !== 'anyone' && pb.looking !== pa.gender) return false;
  if (pa.language !== 'both' && pb.language !== 'both' && pa.language !== pb.language) return false;
  const key = [a.identity, b.identity].sort().join('|');
  if (recentPairBlocks.has(key)) return false;
  if ((store.blocks[a.identity] || []).includes(b.identity)) return false;
  if ((store.blocks[b.identity] || []).includes(a.identity)) return false;
  return true;
}
function startPair(sockA, sockB, extra) {
  const pid = crypto.randomUUID();
  pairs.set(pid, { members: [sockA, sockB], counts: {}, talkAgain: new Set(), friendOffered: false });
  pairOf.set(sockA.id, pid); pairOf.set(sockB.id, pid);
  store.stats.chats++; save();
  const shared = (extra && extra.shared) || [];
  const ice = store.icebreakers.length ? store.icebreakers[Math.floor(Math.random() * store.icebreakers.length)] : '';
  [[sockA, sockB], [sockB, sockA]].forEach(([me, other]) => {
    me.data.lastPartner = other.data.identity;
    me.emit('matched', {
      partner: { identity: other.data.identity, ...other.data.profile },
      scope: extra && extra.scope, shared, icebreaker: ice,
      friend: !!(extra && extra.friend),
    });
  });
  return pid;
}
function tryMatch(entry) {
  let best = null, bestScore = -1;
  for (const q of queue) {
    if (q.socket.id === entry.socket.id) continue;
    if (!q.socket.connected || pairOf.has(q.socket.id)) continue;
    if (!compatible(entry, q)) continue;
    const shared = entry.interests.filter(i => q.interests.includes(i));
    const score = shared.length * 10 + (entry.scope === q.scope ? 1 : 0);
    if (score > bestScore) { bestScore = score; best = { q, shared }; }
  }
  if (!best) { queue.push(entry); return false; }
  queue = queue.filter(q => q.socket.id !== best.q.socket.id);
  startPair(entry.socket, best.q.socket, { shared: best.shared, scope: entry.scope });
  return true;
}
function adminData() {
  return {
    reports: store.reports.slice(-200).reverse(),
    bans: Object.entries(store.bans).map(([identity, b]) => ({ identity, ...b, strikes: store.strikes[identity] || 0 })),
    bannedWords: store.bannedWords, icebreakers: store.icebreakers,
    notice: store.notice, autoBanThreshold: store.autoBanThreshold,
    stats: { ...store.stats, online: onlineCount(), waiting: queue.length, activeChats: pairs.size },
  };
}

io.on('connection', (socket) => {
  socket.data.identity = null;
  socket.data.profile = cleanProfile({});
  socket.data.msgTimes = [];
  broadcastOnline();

  socket.on('hello', (data) => {
    data = data || {};
    const identity = String(data.identity || '').slice(0, 80);
    if (!identity) return;
    if (isBanned(identity)) { socket.emit('banned', { message: 'You have been banned from Strangerly.' }); return; }
    socket.data.identity = identity;
    socket.data.profile = cleanProfile(data.profile);
    if (!socketsByIdentity.has(identity)) socketsByIdentity.set(identity, new Set());
    socketsByIdentity.get(identity).add(socket);
    (data.friends || []).slice(0, 100).forEach(fid => {
      if (!watchers.has(fid)) watchers.set(fid, new Set());
      watchers.get(fid).add(socket);
    });
    const friendsOnline = (data.friends || []).filter(fid => {
      const s = socketsByIdentity.get(fid); return s && s.size > 0;
    });
    socket.emit('hello-ok', { online: onlineCount(), friendsOnline, ...publicSettings() });
    notifyWatchers(identity, true, socket.data.profile);
    broadcastOnline();
  });

  socket.on('profile', (p) => { socket.data.profile = cleanProfile(p); });

  socket.on('find', (data) => {
    if (!socket.data.identity) return;
    if (isBanned(socket.data.identity)) { socket.emit('banned', { message: 'You have been banned from Strangerly.' }); return; }
    if (data && data.profile) socket.data.profile = cleanProfile(data.profile);
    endPair(socket, 'next');
    queue = queue.filter(q => q.socket.id !== socket.id);
    const entry = {
      socket, identity: socket.data.identity, profile: socket.data.profile,
      scope: data && data.scope === 'world' ? 'world' : 'bd',
      interests: Array.isArray(data && data.interests) ? data.interests.slice(0, 6).map(String) : [],
    };
    socket.data.scope = entry.scope; socket.data.interests = entry.interests;
    if (!tryMatch(entry)) socket.emit('waiting', { online: onlineCount() });
  });

  socket.on('cancel-find', () => { queue = queue.filter(q => q.socket.id !== socket.id); });

  socket.on('message', (data) => {
    const partner = partnerOf(socket);
    if (!partner || !data) return;
    const text = String(data.text || '').slice(0, config.maxMessageLength).trim();
    if (!text) return;
    const now = Date.now();
    socket.data.msgTimes = socket.data.msgTimes.filter(t => now - t < config.rateWindowMs);
    if (socket.data.msgTimes.length >= config.rateBurst) { socket.emit('rate-limited'); return; }
    socket.data.msgTimes.push(now);
    const bad = bannedWordIn(text);
    if (bad) {
      const autoBanned = addStrike(socket.data.identity, 'banned words');
      socket.emit('message-blocked', {
        message: 'That word is not allowed here. Please keep it kind.',
        strikes: store.strikes[socket.data.identity] || 0,
      });
      if (autoBanned) socket.emit('banned', { message: 'You have been banned for repeated banned words.' });
      return;
    }
    store.stats.messages++; save();
    const msg = {
      id: String(data.id || crypto.randomUUID()).slice(0, 60),
      text, at: now,
      replyTo: data.replyTo ? { id: String(data.replyTo.id).slice(0, 60), text: String(data.replyTo.text || '').slice(0, 140), mine: !!data.replyTo.mine } : null,
    };
    partner.emit('message', msg);
    socket.emit('message-ack', { id: msg.id });
    const low = text.toLowerCase();
    if (SELF_HARM.some(w => low.includes(w))) socket.emit('selfharm-popup');
    const pair = pairs.get(pairOf.get(socket.id));
    if (pair) {
      pair.counts[socket.id] = (pair.counts[socket.id] || 0) + 1;
      const counts = pair.members.map(m => pair.counts[m.id] || 0);
      if (!pair.friendOffered && counts.every(c => c >= 10)) {
        pair.friendOffered = true;
        pair.members.forEach(m => m.emit('friend-offer'));
      }
    }
  });

  // Live draft check while typing: banned-word warning + self-harm popup.
  // The banned list stays on the server (never sent to clients, no admin
  // secrets involved); draft text is only checked, never stored or logged,
  // and typing alone never earns a strike — only a send attempt does.
  socket.on('check-draft', (data, ack) => {
    if (typeof ack !== 'function') return;
    if (!socket.data.identity) { ack({ bad: false, selfHarm: false }); return; }
    const now = Date.now();
    if (now - (socket.data.lastDraftCheck || 0) < 200) { ack({ bad: false, selfHarm: false, throttled: true }); return; }
    socket.data.lastDraftCheck = now;
    const text = String((data && data.text) || '').slice(0, config.maxMessageLength);
    const low = text.toLowerCase();
    ack({
      seq: data && data.seq,
      bad: !!bannedWordIn(text),
      selfHarm: SELF_HARM.some(w => low.includes(w)),
    });
  });

  socket.on('typing', (v) => { const p = partnerOf(socket); if (p) p.emit('typing', !!v); });
  socket.on('seen', () => { const p = partnerOf(socket); if (p) p.emit('seen'); });
  socket.on('reaction', (data) => {
    const p = partnerOf(socket);
    if (p && data) p.emit('reaction', { id: String(data.id).slice(0, 60), emoji: String(data.emoji || '').slice(0, 4) });
  });
  socket.on('end', () => endPair(socket, 'ended'));
  socket.on('next', () => endPair(socket, 'next'));

  socket.on('talk-again', () => {
    const partner = partnerOf(socket);
    const pid = pairOf.get(socket.id);
    if (partner && pid) {
      const pair = pairs.get(pid);
      pair.talkAgain.add(socket.id);
      partner.emit('talk-again-ask');
      if (pair.talkAgain.size >= 2) {
        const [a, b] = pair.members;
        pairs.delete(pid); pairOf.delete(a.id); pairOf.delete(b.id);
        startPair(a, b, { scope: socket.data.scope || 'bd', shared: [] });
      }
      return;
    }
    const targetId = socket.data.lastPartner;
    if (!targetId) return;
    const set = socketsByIdentity.get(targetId);
    if (!set || !set.size) { socket.emit('talk-again-gone'); return; }
    [...set][0].emit('talk-again-invite', { from: socket.data.identity, profile: socket.data.profile });
  });
  socket.on('talk-again-accept', (data) => {
    const set = socketsByIdentity.get(data && data.from);
    if (!set || !set.size) return;
    const other = [...set][0];
    endPair(socket, 'next'); endPair(other, 'next');
    startPair(socket, other, { scope: 'bd', shared: [] });
  });

  socket.on('report', (data) => {
    const partner = partnerOf(socket);
    const reportedId = (partner && partner.data.identity) || socket.data.lastPartner;
    if (!reportedId) return;
    const reasons = ['Spam, ads or selling', 'Bot or AI', 'Abuse or harassment', 'Underage or unsafe', 'Sexual content', 'Other'];
    const reason = reasons.includes(data && data.reason) ? data.reason : 'Other';
    store.reports.push({
      id: crypto.randomUUID(), at: Date.now(),
      reporter: socket.data.identity, reported: reportedId,
      reportedName: partner ? partner.data.profile.nickname : '', reason,
    });
    if (store.reports.length > 1000) store.reports = store.reports.slice(-1000);
    save();
    recentPairBlocks.add([socket.data.identity, reportedId].sort().join('|'));
    socket.emit('report-done');
    addStrike(reportedId, 'reports');
  });

  socket.on('block', () => {
    const partner = partnerOf(socket);
    const targetId = (partner && partner.data.identity) || socket.data.lastPartner;
    if (!targetId) return;
    if (!store.blocks[socket.data.identity]) store.blocks[socket.data.identity] = [];
    if (!store.blocks[socket.data.identity].includes(targetId)) store.blocks[socket.data.identity].push(targetId);
    recentPairBlocks.add([socket.data.identity, targetId].sort().join('|'));
    save();
    endPair(socket, 'blocked');
    socket.emit('block-done');
  });

  socket.on('friend-request', () => {
    const partner = partnerOf(socket);
    if (!partner) return;
    partner.emit('friend-request', { from: socket.data.identity, profile: socket.data.profile });
    socket.emit('friend-request-sent');
  });
  socket.on('friend-response', (data) => {
    const partner = partnerOf(socket);
    if (!partner) return;
    if (data && data.accept) {
      socket.emit('friend-added', { identity: partner.data.identity, ...partner.data.profile });
      partner.emit('friend-added', { identity: socket.data.identity, ...socket.data.profile });
    } else partner.emit('friend-declined');
  });
  socket.on('friend-invite', (data) => {
    const toId = String((data && data.to) || '');
    const set = socketsByIdentity.get(toId);
    if (!set || !set.size) { socket.emit('invite-offline'); return; }
    const inviteId = crypto.randomUUID();
    pendingInvites.set(inviteId, { from: socket, toIdentity: toId });
    [...set].forEach(s => s.emit('friend-invite', { inviteId, from: socket.data.identity, profile: socket.data.profile }));
    socket.emit('invite-sent');
    setTimeout(() => pendingInvites.delete(inviteId), 60000);
  });
  socket.on('invite-response', (data) => {
    const inv = pendingInvites.get(data && data.inviteId);
    if (!inv) return;
    pendingInvites.delete(data.inviteId);
    if (!data.accept) { inv.from.emit('invite-declined'); return; }
    endPair(socket, 'next'); endPair(inv.from, 'next');
    queue = queue.filter(q => q.socket.id !== socket.id && q.socket.id !== inv.from.id);
    startPair(inv.from, socket, { friend: true, scope: 'bd', shared: [] });
  });

  socket.on('rating', (data) => {
    const stars = Math.max(1, Math.min(5, Number(data && data.stars) || 0));
    if (stars) { store.stats.ratings++; store.stats.ratingSum += stars; save(); }
  });

  socket.on('admin-login', (data) => {
    if (data && String(data.password || '') === config.adminPassword) {
      socket.data.isAdmin = true;
      socket.emit('admin-ok', adminData());
    } else socket.emit('admin-denied');
  });
  socket.on('admin-action', (data) => {
    if (!socket.data.isAdmin || !data) return;
    const t = data.type;
    if (t === 'ban' && data.identity) {
      store.bans[data.identity] = { at: Date.now(), reason: String(data.reason || 'Banned by admin'), auto: false };
      save(); kickIdentity(data.identity, 'You have been banned from Strangerly.');
    } else if (t === 'unban' && data.identity) {
      delete store.bans[data.identity]; store.strikes[data.identity] = 0; save();
    } else if (t === 'clear-report' && data.id) {
      store.reports = store.reports.filter(r => r.id !== data.id); save();
    } else if (t === 'save-settings') {
      if (Array.isArray(data.bannedWords)) store.bannedWords = data.bannedWords.map(w => String(w).trim().toLowerCase()).filter(Boolean).slice(0, 500);
      if (Array.isArray(data.icebreakers)) store.icebreakers = data.icebreakers.map(w => String(w).trim()).filter(Boolean).slice(0, 100);
      if (typeof data.notice === 'string') store.notice = data.notice.slice(0, 200);
      if (Number.isFinite(Number(data.autoBanThreshold))) store.autoBanThreshold = Math.max(0, Math.min(100, Number(data.autoBanThreshold)));
      save(); io.emit('settings', publicSettings());
    }
    socket.emit('admin-data', adminData());
  });

  socket.on('disconnect', () => {
    queue = queue.filter(q => q.socket.id !== socket.id);
    endPair(socket, 'disconnected');
    const id = socket.data.identity;
    if (id) {
      const set = socketsByIdentity.get(id);
      if (set) { set.delete(socket); if (!set.size) { socketsByIdentity.delete(id); notifyWatchers(id, false, socket.data.profile); } }
    }
    watchers.forEach(set => set.delete(socket));
    broadcastOnline();
  });
});

server.listen(config.port, () => console.log('Strangerly listening on port ' + config.port));
