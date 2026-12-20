// WeStrangers — anonymous stranger text chat.
// Express + Socket.io. Runs free on Render; premium later = bigger
// instance / custom domain in Render settings, no code change.
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Server } = require('socket.io');
const config = require('./config');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: (origin,cb)=>{
  if(!origin) return cb(null,true);
  try{const u=new URL(origin);
    if(config.allowedOrigins.includes(origin)||u.hostname==='localhost'||u.hostname==='127.0.0.1') return cb(null,true);
  }catch(e){}
  cb(new Error('Origin not allowed'));
} }, maxHttpBufferSize: 1e6 });

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy ? 1 : false);
// gzip compression + cache headers (no extra dependency)
app.use((req,res,next)=>{
  res.set('X-Content-Type-Options','nosniff');
  res.set('Referrer-Policy','strict-origin-when-cross-origin');
  res.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.set('X-Frame-Options','DENY');
  res.set('Cross-Origin-Opener-Policy','same-origin');
  res.set('Cross-Origin-Resource-Policy','same-site');
  if(req.secure||req.headers['x-forwarded-proto']==='https')
    res.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');
  res.set('Content-Security-Policy',[
    "default-src 'self'","script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'","img-src 'self' data: https:",
    "connect-src 'self' ws: wss: https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com","font-src 'self' data:",
    "object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'none'"
  ].join('; '));
  const origSend=res.send.bind(res);
  res.send=(body)=>{
    try{
      const type=String(res.get('Content-Type')||'');
      // Never re-compress a body that is already encoded (e.g. the
      // pre-gzipped index) — double gzip shows as garbled binary.
      if(req.method==='GET' && !res.get('Content-Encoding') && acceptsGzip(req) &&
         (typeof body==='string'||Buffer.isBuffer(body)) && Buffer.byteLength(body)>1024 &&
         /(text|javascript|json|xml|manifest)/.test(type)){
        res.set('Content-Encoding','gzip'); res.set('Vary','Accept-Encoding');
        res.removeHeader('Content-Length');
        return origSend(zlib.gzipSync(body));
      }
    }catch(e){}
    return origSend(body);
  };
  next();
});
function acceptsGzip(req){
  const ae=String(req.headers['accept-encoding']||'').toLowerCase();
  return ae.split(',').some(part=>{
    const [name,...params]=part.trim().split(';').map(s=>s.trim());
    if(name!=='gzip'&&name!=='*') return false;
    const q=params.find(p=>p.startsWith('q='));
    return !q||parseFloat(q.slice(2))>0;
  });
}
let indexCache=null;
function loadIndex(){const p=path.join(__dirname,'index.html');const st=fs.statSync(p);
  if(!indexCache||indexCache.mtime!==st.mtimeMs){const body=fs.readFileSync(p);
    indexCache={mtime:st.mtimeMs,body,gz:zlib.gzipSync(body),
      etag:'"'+crypto.createHash('sha256').update(body).digest('hex').slice(0,24)+'"'};}
  return indexCache;}
const sendIndex=(req,res)=>{const c=loadIndex();const gz=acceptsGzip(req);
  const etag=gz?c.etag.replace(/"$/,'-gz"'):c.etag;
  res.set('Cache-Control','no-cache');res.set('ETag',etag);res.set('Vary','Accept-Encoding');
  res.type('text/html; charset=utf-8');
  if(req.headers['if-none-match']===etag) return res.status(304).end();
  if(gz){res.set('Content-Encoding','gzip');res.set('Content-Length',c.gz.length);return res.end(c.gz);}
  res.set('Content-Length',c.body.length);return res.end(c.body)};
app.get('/', sendIndex);
app.get('/manifest.webmanifest',(req,res)=>{res.set('Cache-Control','public, max-age=86400');
 res.type('application/manifest+json').send(JSON.stringify({name:'WeStrangers',short_name:'WeStrangers',
 description:'Anonymous chat with random strangers online',start_url:'/',scope:'/',display:'standalone',
 background_color:'#0b1220',theme_color:'#0b1220',icons:[{src:'/logo.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}]}))});
app.get('/sw.js',(req,res)=>{res.set('Cache-Control','no-cache');res.type('application/javascript').send(
 "const C='westangers-"+loadIndex().etag.replace(/"/g,'')+"-gzfix1';self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/logo.png','/manifest.webmanifest'])).then(()=>self.skipWaiting()))});"+
 "self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});"+
 "self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;const u=new URL(e.request.url);if(u.origin!==location.origin||u.pathname.startsWith('/socket.io')||u.pathname==='/health')return;const stat=['/logo.png','/manifest.webmanifest'].includes(u.pathname);e.respondWith(fetch(e.request).then(r=>{if(stat){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request)))});"+
 "self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if('focus'in c)return c.focus()}return clients.openWindow('/')}))});")});
['/respect','/terms','/privacy','/safety','/help','/feedback','/protect','/appeal','/walkthrough','/transparency','/updates','/faq','/fakes','/admin'].forEach(r=>app.get(r,sendIndex));
// Google Search Console ownership verification (HTML file method).
// If the downloaded google*.html file was uploaded to the repo root, serve
// that exact file; otherwise synthesize its standard content from the
// filename, so verification works either way.
app.get(/^\/google[0-9a-zA-Z_-]+\.html$/,(req,res)=>{
  const name=path.basename(req.path);
  if(!/^google[0-9a-zA-Z_-]+\.html$/.test(name)) return res.status(404).end();
  res.set('Cache-Control','no-cache');
  const file=path.join(__dirname,name);
  try{
    if(fs.statSync(file).isFile())
      return res.type('text/html; charset=utf-8').send(fs.readFileSync(file));
  }catch(e){}
  return res.type('text/html; charset=utf-8').send('google-site-verification: '+name);
});
app.get('/logo.png',(req,res)=>{res.set('Cache-Control','public, max-age=604800, immutable');res.sendFile(path.join(__dirname,'logo.png'))});
app.get('/favicon.ico',(req,res)=>res.sendFile(path.join(__dirname,'logo.png')));
app.get('/health', (req, res) => res.json({ ok: true, storage: dbReady?'database':'file', adminConfigured: !!(config.adminPassword&&config.adminPassword!=='change-me') }));
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    '# WeStrangers',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/',
    '',
    'Sitemap: https://westrangers.onrender.com/sitemap.xml',
    ''
  ].join('\n'));
});
app.get('/sitemap.xml', (req, res) => {
  const base = 'https://westrangers.onrender.com';
  const pages = [['/', '1.0', 'daily'], ['/help', '0.8', 'weekly'], ['/faq', '0.8', 'weekly'], ['/safety', '0.7', 'monthly'], ['/respect', '0.7', 'monthly'], ['/terms', '0.5', 'monthly'], ['/privacy', '0.5', 'monthly'], ['/transparency', '0.6', 'monthly'], ['/updates', '0.6', 'weekly']];
  const today = new Date().toISOString().slice(0, 10);
  const urls = pages.map(([p, pr, cf]) => `  <url><loc>${base}${p}</loc><lastmod>${today}</lastmod><changefreq>${cf}</changefreq><priority>${pr}</priority></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<!-- WeStrangers -->\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});

const DATA_FILE = path.join(__dirname, 'data.json');
const DEFAULT_BANNED = ['fuck', 'bitch', 'bastard', 'motherfucker', 'chudi', 'magi', 'khanki', 'baler','চুদি','মাগি','খানকি','বালের','শুয়োরেরবাচ্চা','হারামজাদা','কুত্তারবাচ্চা'];
const DEFAULT_ICEBREAKERS = [
  'Cha naki coffee?', 'Shesh kon cinema dekhcho?', 'Bristi valo lage naki rod?',
  'Pahare jaba naki somudre?', 'Biriyani naki khichuri?', 'Gaan shuno naki boi poro?',
  'Sokal e utha manush naki raat jaga?', 'Cat person naki dog person?',
  'Dhaka r jam e shobcheye biroktikor ki?', 'Ekta superpower pele ki niba?',
];
let store = {
  reports: [], feedback: [], bans: {}, strikes: {}, blocks: {},
  protectedDetails: [], appeals: [], helpReports: [], dangerAlerts: [], warnings: {},
  offlineMessages: {}, friendLinks: {}, friendClaims: {}, identitySecrets: {}, softSignals: {}, identitySeen: {}, reportMarks: {},
  bannedWords: [...DEFAULT_BANNED], icebreakers: [...DEFAULT_ICEBREAKERS],
  notice: '', autoBanThreshold: 5,
  sponsor: { enabled: false, title: '', text: '', url: '', image: '', button: '' },
  stats: { chats: 0, messages: 0, ratings: 0, ratingSum: 0, blocked: 0, bans: 0, appeals: 0 },
};
function mergeStore(loaded){ if(loaded&&typeof loaded==='object')
  store = { ...store, ...loaded, stats: { ...store.stats, ...(loaded.stats || {}) } }; }
try {
  if (fs.existsSync(DATA_FILE)) mergeStore(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
} catch (e) { console.log('data.json load skipped:', e.message); }
// Permanent storage: set DATABASE_URL (free Neon/Supabase Postgres) on
// Render and reports/bans/settings/offline messages survive restarts.
// Without it the file fallback above is used (free Render = temporary).
let dbPool=null, dbReady=false;
async function initDb(){
  if(!config.databaseUrl) return;
  try{
    const { Pool } = require('pg');
    dbPool=new Pool({connectionString:config.databaseUrl,
      ssl:/localhost|127\.0\.0\.1/.test(config.databaseUrl)?false:{rejectUnauthorized:false},max:3});
    await dbPool.query('CREATE TABLE IF NOT EXISTS westangers_store (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())');
    const r=await dbPool.query('SELECT data FROM westangers_store WHERE id=1');
    if(r.rows[0]) mergeStore(r.rows[0].data);
    dbReady=true; console.log('WeStrangers storage: database');
    save();
  }catch(e){ console.log('DATABASE_URL set but DB unavailable, using file:',e.message); dbPool=null; }
}
// Offline friend messages: friends only (mutual friend link, see below),
// stored until the friend next opens WeStrangers, then deleted on ack.
// Hard limits + 7-day expiry keep the queue small and private by default.
const OFFLINE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OFFLINE_MAX_PER_RECIPIENT = 50;
const OFFLINE_MAX_PER_PAIR = 20;
if (!store.offlineMessages || typeof store.offlineMessages !== 'object') store.offlineMessages = {};
if (!store.friendLinks || typeof store.friendLinks !== 'object') store.friendLinks = {};
if (!store.friendClaims || typeof store.friendClaims !== 'object') store.friendClaims = {};
if (!store.identitySecrets || typeof store.identitySecrets !== 'object') store.identitySecrets = {};
if (!store.softSignals || typeof store.softSignals !== 'object') store.softSignals = {};
function pruneOffline() {
  const now = Date.now(); let changed = false;
  for (const [to, list] of Object.entries(store.offlineMessages)) {
    if (!Array.isArray(list)) { delete store.offlineMessages[to]; changed = true; continue; }
    const kept = list.filter(m => m && m.expiresAt > now).slice(-OFFLINE_MAX_PER_RECIPIENT);
    if (kept.length !== list.length) changed = true;
    if (kept.length) store.offlineMessages[to] = kept;
    else delete store.offlineMessages[to];
  }
  return changed;
}
function mutualFriends(a, b) {
  return (store.friendLinks[a] || []).includes(b) && (store.friendLinks[b] || []).includes(a);
}
function linkFriends(a, b) {
  [ [a, b], [b, a] ].forEach(([x, y]) => {
    if (!Array.isArray(store.friendLinks[x])) store.friendLinks[x] = [];
    if (!store.friendLinks[x].includes(y)) store.friendLinks[x] = [...store.friendLinks[x], y].slice(-100);
  });
}
function rebuildFriendLinks(identity){
  // A claimed friend only becomes a verified link when BOTH sides claim
  // each other (or linkFriends created it after an accepted request).
  // One client can no longer overwrite another person's friend list.
  const claimed=store.friendClaims[identity]||[];
  const verified=claimed.filter(fid=>(store.friendClaims[fid]||[]).includes(identity)||
    ((store.friendLinks[identity]||[]).includes(fid)&&(store.friendLinks[fid]||[]).includes(identity)));
  store.friendLinks[identity]=[...new Set(verified)].slice(0,100);
  verified.forEach(fid=>{
    if(!Array.isArray(store.friendLinks[fid]))store.friendLinks[fid]=[];
    if(!store.friendLinks[fid].includes(identity))store.friendLinks[fid]=[...store.friendLinks[fid],identity].slice(-100);
  });
}
function unlinkFriends(a, b) {
  if (Array.isArray(store.friendClaims[a])) store.friendClaims[a]=store.friendClaims[a].filter(x=>x!==b);
  if (Array.isArray(store.friendClaims[b])) store.friendClaims[b]=store.friendClaims[b].filter(x=>x!==a);
  if (Array.isArray(store.friendLinks[a])) store.friendLinks[a] = store.friendLinks[a].filter(x => x !== b);
  if (Array.isArray(store.friendLinks[b])) store.friendLinks[b] = store.friendLinks[b].filter(x => x !== a);
  // Removing a friend also drops anything still queued between the pair.
  if (Array.isArray(store.offlineMessages[a]))
    store.offlineMessages[a] = store.offlineMessages[a].filter(m => m.from !== b);
  if (Array.isArray(store.offlineMessages[b]))
    store.offlineMessages[b] = store.offlineMessages[b].filter(m => m.from !== a);
}
function pruneStore(){
  const now=Date.now(), D=86400000;
  const cut=(arr,days,cap)=>Array.isArray(arr)?arr.filter(x=>x&&(!x.at||now-x.at<days*D)).slice(-cap):[];
  store.reports=cut(store.reports,90,500); store.feedback=cut(store.feedback,90,500);
  store.helpReports=cut(store.helpReports,90,500); store.appeals=cut(store.appeals,90,500);
  store.dangerAlerts=cut(store.dangerAlerts,90,300);
  store.protectedDetails=cut(store.protectedDetails,180,500);
  if(!store.identitySeen||typeof store.identitySeen!=='object')store.identitySeen={};
  if(!store.reportMarks||typeof store.reportMarks!=='object')store.reportMarks={};
  for(const k of Object.keys(store.reportMarks)) if(now-store.reportMarks[k].at>7*D) delete store.reportMarks[k];
  for(const id of Object.keys(store.identitySecrets||{})){
    const seen=store.identitySeen[id]||0;
    if(seen&&now-seen>365*D&&!store.bans[id]){delete store.identitySecrets[id];delete store.identitySeen[id];
      delete store.friendClaims[id];delete store.friendLinks[id];delete store.blocks[id];delete store.strikes[id];}
  }
  for(const id of Object.keys(store.blocks||{})) store.blocks[id]=(store.blocks[id]||[]).slice(-200);
  pruneSoftSignals();
}
store.bannedWords=[...new Set([...(store.bannedWords||[]),...DEFAULT_BANNED])];
pruneOffline(); pruneStore();
setInterval(()=>{pruneOffline();pruneStore();save();},3600000).unref?.();
let saveTimer = null, lastSavedHash='';
function save() {
  if(saveTimer) return; // coalesce bursts (every message) into one write
  saveTimer = setTimeout(async () => {
    saveTimer=null;
    let json; try{json=JSON.stringify(store);}catch(e){return}
    const hash=crypto.createHash('sha256').update(json).digest('hex');
    if(hash===lastSavedHash) return; lastSavedHash=hash;
    fs.writeFile(DATA_FILE, json, ()=>{});
    if(dbPool&&dbReady){ try{
      await dbPool.query('INSERT INTO westangers_store(id,data) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET data=$1,updated_at=now()',[json]);
    }catch(e){ console.log('db save failed:',e.message); lastSavedHash=''; } }
  }, 2000);
}

const SELF_HARM = ['suicide', 'kill myself', 'end my life', 'self harm', 'self-harm',
  'ami morbo', 'more jabo', 'bachte chai na', 'attohotta', 'nijeke mere', 'আত্মহত্যা', 'মরে যাব', 'বাঁচতে চাই না'];
function cleanProfile(p) {
  p = p || {};
  const nick = String(p.nickname || '').trim().slice(0, 24) || ('stranger' + Math.floor(100 + Math.random() * 900));
  const gender = ['boy', 'girl'].includes(p.gender) ? p.gender : 'boy';
  return {
    nickname: nick.replace(/[<>]/g, ''),
    avatar: ['🦊','🐱','🐰','🐺','🐼','🦁','🐸','🦄','🐯','🐨','🦉','🐙'].includes(p.avatar) ? p.avatar : '🦊',
    gender,
    // Opposite-gender preference is automatic from I AM (boy -> girl,
    // girl -> boy; only Boy/Girl exist now). Any old client-sent
    // "looking" value is ignored; matching treats this as a soft
    // preference with a short-wait fallback to whoever is available
    // (same gender included) — see genderMatchOk.
    looking: gender === 'boy' ? 'girl' : 'boy',
    language: ['both', 'bangla', 'english'].includes(p.language) ? p.language : 'both',
  };
}

// Country only (never city/IP): CDN geo header first, then the client's
// timezone/language hint. Render does not send a geo header, so the
// timezone hint is what usually resolves e.g. Asia/Dhaka -> Bangladesh.
const TZ_COUNTRY = {
  'Asia/Dhaka':'BD','Asia/Kolkata':'IN','Asia/Calcutta':'IN','Asia/Karachi':'PK',
  'Asia/Kathmandu':'NP','Asia/Katmandu':'NP','Asia/Colombo':'LK','Asia/Yangon':'MM',
  'Asia/Rangoon':'MM','Asia/Bangkok':'TH','Asia/Kuala_Lumpur':'MY','Asia/Singapore':'SG',
  'Asia/Jakarta':'ID','Asia/Makassar':'ID','Asia/Jayapura':'ID','Asia/Manila':'PH',
  'Asia/Hong_Kong':'HK','Asia/Shanghai':'CN','Asia/Taipei':'TW','Asia/Tokyo':'JP',
  'Asia/Seoul':'KR','Asia/Dubai':'AE','Asia/Riyadh':'SA','Asia/Qatar':'QA',
  'Asia/Kuwait':'KW','Asia/Muscat':'OM','Asia/Bahrain':'BH','Asia/Baghdad':'IQ',
  'Asia/Tehran':'IR','Asia/Kabul':'AF','Asia/Tashkent':'UZ','Asia/Almaty':'KZ',
  'Europe/London':'GB','Europe/Dublin':'IE','Europe/Paris':'FR','Europe/Berlin':'DE',
  'Europe/Madrid':'ES','Europe/Rome':'IT','Europe/Amsterdam':'NL','Europe/Brussels':'BE',
  'Europe/Stockholm':'SE','Europe/Oslo':'NO','Europe/Copenhagen':'DK','Europe/Helsinki':'FI',
  'Europe/Warsaw':'PL','Europe/Prague':'CZ','Europe/Vienna':'AT','Europe/Zurich':'CH',
  'Europe/Lisbon':'PT','Europe/Athens':'GR','Europe/Istanbul':'TR','Europe/Moscow':'RU',
  'America/New_York':'US','America/Chicago':'US','America/Denver':'US','America/Phoenix':'US',
  'America/Los_Angeles':'US','America/Anchorage':'US','Pacific/Honolulu':'US',
  'America/Toronto':'CA','America/Vancouver':'CA','America/Winnipeg':'CA','America/Halifax':'CA',
  'America/Mexico_City':'MX','America/Sao_Paulo':'BR','America/Argentina/Buenos_Aires':'AR',
  'America/Santiago':'CL','America/Bogota':'CO','America/Lima':'PE',
  'Australia/Sydney':'AU','Australia/Melbourne':'AU','Australia/Brisbane':'AU','Australia/Perth':'AU',
  'Pacific/Auckland':'NZ','Africa/Cairo':'EG','Africa/Lagos':'NG','Africa/Johannesburg':'ZA',
  'Africa/Nairobi':'KE','Africa/Accra':'GH','Africa/Casablanca':'MA',
};
const LANG_COUNTRY = { bn:'BD', ur:'PK', ne:'NP', si:'LK', my:'MM', th:'TH', ms:'MY',
  id:'ID', fil:'PH', tl:'PH', ja:'JP', ko:'KR', zh:'CN', hi:'IN', fa:'IR', ps:'AF' };
function countryFromCode(code) {
  code = String(code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || ['XX','T1','A1','A2','EU','AP'].includes(code)) return null;
  let name = code;
  try { name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code; } catch (e) {}
  const flag = String.fromCodePoint(...[...code].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
  return { code, name, flag };
}
function countryFromHeaders(headers) {
  headers = headers || {};
  for (const h of ['cf-ipcountry','x-vercel-ip-country','cloudfront-viewer-country','x-country-code','x-geo-country']) {
    const c = countryFromCode(headers[h]);
    if (c) return c;
  }
  return null;
}
function countryFromHint(hint) {
  hint = hint || {};
  const tz = String(hint.tz || '').slice(0, 60);
  if (TZ_COUNTRY[tz]) return countryFromCode(TZ_COUNTRY[tz]);
  const lang = String(hint.lang || '').toLowerCase().slice(0, 20);
  const parts = lang.split('-');
  if (parts[0] === 'bn' && parts[1] === 'in') return countryFromCode('IN');
  if (LANG_COUNTRY[parts[0]]) return countryFromCode(LANG_COUNTRY[parts[0]]);
  return null;
}

function normalizeText(t){return String(t||'')
  .replace(/[\u200B-\u200D\uFEFF\u00AD]/g,'')
  .replace(/[аеоірсху]/gi,m=>({'а':'a','е':'e','о':'o','і':'i','р':'p','с':'c','х':'x','у':'y'}[m.toLowerCase()]||m))
  .normalize('NFKC');}
const NUM_WORDS={zero:'0',oh:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',
 'শূন্য':'0','এক':'1','দুই':'2','তিন':'3','চার':'4','পাঁচ':'5','ছয়':'6','সাত':'7','আট':'8','নয়':'9',
 shunno:'0',ek:'1',dui:'2',tin:'3',char:'4',pach:'5',choy:'6',shat:'7',sat:'7',aat:'8',noy:'9'};
function numberWordsToDigits(t){return normalizeText(t).toLowerCase().split(/[^a-z0-9\u0980-\u09FF]+/)
  .map(w=>NUM_WORDS[w]!==undefined?NUM_WORDS[w]:w).join(' ');}
function squashWord(t){return normalizeText(t).toLowerCase()
  .replace(/[@4]/g,'a').replace(/0/g,'o').replace(/[1!|]/g,'i').replace(/3/g,'e').replace(/5/g,'s').replace(/7/g,'t')
  .replace(/[^a-z\u0980-\u09FF]/g,'').replace(/(.)\1{2,}/g,'$1$1')}
function bannedWordIn(text) {
  const low = ' ' + normalizeText(text).toLowerCase().replace(/[^a-z\u0980-\u09FF ]/g, ' ') + ' ';
  const squashed = squashWord(text); // catches f.u.c.k / f u c k / fuuuck
  return store.bannedWords.find(w => {
    if(!w) return false;
    const word=w.toLowerCase().trim();
    if(low.includes(' ' + word + ' ')) return true;
    const sw=squashWord(word);
    return sw.length>=3 && squashed.includes(sw);
  }) || null;
}
function normDetail(t){return String(t||'').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g,'')}
function protectedHit(text){const n=normDetail(text);if(n.length<4)return null;
 return (store.protectedDetails||[]).find(p=>p.norm&&p.norm.length>=4&&n.includes(p.norm))||null}
const DANGER=['i will kill','kill you','bomb','attack them','burn your house','mere felbo','khun korbo','boma marbo','agun lagiye'];
function dangerHit(text){const low=text.toLowerCase();return DANGER.some(w=>low.includes(w))}
function contactKind(text,isFriend){
 text=normalizeText(text);
 const compact=(text+' '+numberWordsToDigits(text)).replace(/[\s\-().]/g,'');
 if(/(\+?8801[3-9]\d{8}|01[3-9]\d{8}|\+\d{10,15})/.test(compact))return 'phone';
 if(/\b\d[\d ]{8,}\d\b/.test(text)&&text.replace(/\D/g,'').length>=10)return 'phone';
 if(isFriend)return null; // friends may share socials/links, never phone/protected
 if(/(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|bd|io|me|link|site)\b)/i.test(text))return 'link';
 if(/(facebook|instagram|whatsapp|telegram|messenger|snapchat|tiktok|fb\.com|insta\b|@[a-z0-9_.]{3,})/i.test(text))return 'social';
 return null}
function banIdFor(id){const b=store.bans[id];if(!b)return null;
 if(!b.banId){b.banId='BAN-'+crypto.randomBytes(3).toString('hex').toUpperCase();save()}return b.banId}
function banPayload(id,msg){const b=store.bans[id]||{};return {message:msg||'You have been banned from WeStrangers.',
 banId:banIdFor(id),reason:b.reason||'',at:b.at||null}}
function makeBan(id,reason,auto){if(store.bans[id])return store.bans[id];
 // a banned sender's queued offline messages never deliver
 for(const to of Object.keys(store.offlineMessages||{}))
  store.offlineMessages[to]=(store.offlineMessages[to]||[]).filter(m=>m.from!==id);
 delete store.offlineMessages[id];
 store.bans[id]={at:Date.now(),reason,auto:!!auto,banId:'BAN-'+crypto.randomBytes(3).toString('hex').toUpperCase()};
 const sig=identitySignals.get(id); // soft-ban signal: same IP/device returning = quiet zone
 if(sig){[sig.ip,sig.device].filter(Boolean).forEach(k=>store.softSignals[k]={at:Date.now(),until:Date.now()+30*24*3600*1000})}
 pruneSoftSignals();
 store.stats.bans=(store.stats.bans||0)+1;save();return store.bans[id]}
const identitySignals=new Map();
function hashSig(v){return v?crypto.createHash('sha256').update((process.env.SIGNAL_SALT||'westangers')+':'+String(v)).digest('hex').slice(0,32):''}
function pruneSoftSignals(){const now=Date.now();
 for(const k of Object.keys(store.softSignals||{})) if(!store.softSignals[k]||store.softSignals[k].until<now) delete store.softSignals[k];}
function softFlagged(socket){const sig=socket&&socket.data&&socket.data.signals; if(!sig)return false; pruneSoftSignals();
 return !!((sig.ip&&store.softSignals[sig.ip])||(sig.device&&store.softSignals[sig.device]));}
function quietZone(id,socket){return (store.strikes[id]||0)>=3||softFlagged(socket)}
function isBanned(id) { return !!(id && store.bans[id]); }
function addStrike(id, why) {
  if (!id) return false;
  store.strikes[id] = (store.strikes[id] || 0) + 1;
  save();
  if (store.autoBanThreshold > 0 && store.strikes[id] >= store.autoBanThreshold && !store.bans[id]) {
    if (!store.warnings[id]) { // warning page before first auto-ban
      store.warnings[id] = { at: Date.now(), why }; save();
      const set = socketsByIdentity.get(id);
      if (set) set.forEach(s2 => s2.emit('warning', { why, strikes: store.strikes[id] }));
      return false;
    }
    makeBan(id, 'Auto-ban: repeated ' + why, true);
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
const pendingTalkAgain = new Map();
const recentPairBlocks = new Set();

function onlineCount(){const seen=new Set();let anon=0;
  for(const s of io.sockets.sockets.values()){if(s.data.isAdmin)continue;
    if(s.data.identity)seen.add(s.data.identity);else anon++;}
  return seen.size+anon;}
let onlineTimer=null,lastOnlineSent=-1;
function broadcastOnline(){ if(onlineTimer)return;
  onlineTimer=setTimeout(()=>{onlineTimer=null;const n=onlineCount();
    if(n!==lastOnlineSent){lastOnlineSent=n;io.emit('online',n)}},5000); }
// Sponsor image: https URL, or an uploaded data URL (admin file picker,
// client-resized). Caps keep every visitor's settings payload light.
const SPONSOR_IMG_MAX_CHARS = 262144; // ~196 KB decoded
function cleanSponsorImage(v) {
  v = String(v || '');
  if (/^https:\/\//.test(v)) return v.slice(0, 500);
  const m = v.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!m || v.length > SPONSOR_IMG_MAX_CHARS || m[2].length % 4 !== 0) return '';
  let head;
  try { head = Buffer.from(m[2].slice(0, 64), 'base64'); } catch (e) { return ''; }
  const kind = m[1];
  const ok = kind === 'png'
    ? head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
    : kind === 'jpeg'
      ? head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
      : head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP';
  return ok ? v : '';
}
if (store.sponsor) store.sponsor.image = cleanSponsorImage(store.sponsor.image);
function publicSettings() { return { notice: store.notice, icebreakers: store.icebreakers,
 supportEmail: config.supportEmail || '', reportEmail: config.reportEmail || '', contactEmail: config.contactEmail || '',
 turnstileSiteKey: config.turnstileSiteKey || '', sponsor: store.sponsor || { enabled:false } }; }
function transparencyData(){return {chats:store.stats.chats,messages:store.stats.messages,
 reports:store.reports.length,blocked:store.stats.blocked||0,bans:store.stats.bans||Object.keys(store.bans).length,
 activeBans:Object.keys(store.bans).length,appeals:(store.appeals||[]).length,
 dangerAlerts:(store.dangerAlerts||[]).length,protectedCount:(store.protectedDetails||[]).length,
 avgRating:store.stats.ratings?+(store.stats.ratingSum/store.stats.ratings).toFixed(1):null,online:onlineCount()}}
function deliverOffline(identity) {
  pruneOffline();
  const list = store.offlineMessages[identity] || [];
  if (!list.length) return 0;
  const set = socketsByIdentity.get(identity);
  if (!set || !set.size) return 0;
  // Deleted only when the client acks (it stores them on-device first),
  // so a disconnect mid-delivery cannot lose a message; the client
  // dedupes by id if a batch is ever delivered twice.
  set.forEach(s => s.emit('offline-messages', list));
  return list.length;
}
function notifyWatchers(identity, online, profile, country) {
  const set = watchers.get(identity);
  if (set) set.forEach(s => s.emit('friend-presence', { identity, online, profile, country: country || null }));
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
  if (set) set.forEach(s => { endPair(s, 'banned'); s.emit('banned', banPayload(identity, msg)); });
}
// Opposite-gender preference (soft, never a hard filter):
// boy mainly matches girl and girl mainly matches boy, based on each
// person's own I AM selection (only Boy/Girl). A same-gender pair
// (boy-boy / girl-girl) only matches once at least one side has
// waited this long, so if the opposite gender is scarce whoever is
// available still matches after a short wait instead of searching
// forever.
const GENDER_FALLBACK_MS = 8000;
function isOppositeGender(a, b) {
  const ga = a.profile.gender, gb = b.profile.gender;
  return (ga === 'boy' && gb === 'girl') || (ga === 'girl' && gb === 'boy');
}
function genderMatchOk(a, b, now) {
  if (isOppositeGender(a, b)) return true;
  const waited = Math.max(now - (a.since || now), now - (b.since || now));
  return waited >= GENDER_FALLBACK_MS;
}
function compatible(a, b, relax) {
  relax=relax||0;
  if (a.identity === b.identity) return false;
  if (relax<2) {
    if (a.scope === 'bd' && b.scope !== 'bd') return false;
    if (b.scope === 'bd' && a.scope !== 'bd') return false;
  }
  const pa = a.profile, pb = b.profile;
  if (!genderMatchOk(a, b, Date.now())) return false;
  if (relax<1 && pa.language !== 'both' && pb.language !== 'both' && pa.language !== pb.language) return false;
  const key = [a.identity, b.identity].sort().join('|');
  if (recentPairBlocks.has(key)) return false;
  if ((store.blocks[a.identity] || []).includes(b.identity)) return false;
  if ((store.blocks[b.identity] || []).includes(a.identity)) return false;
  if (quietZone(a.identity,a.socket) !== quietZone(b.identity,b.socket)) return false; // quiet zone: flagged only match flagged
  return true;
}
function startPair(sockA, sockB, extra) {
  const pid = crypto.randomUUID();
  pairs.set(pid, { members: [sockA, sockB], counts: {}, history: [], talkAgain: new Set(), friendOffered: false, friend: !!(extra && extra.friend) });
  pairOf.set(sockA.id, pid); pairOf.set(sockB.id, pid);
  store.stats.chats++; save();
  const shared = (extra && extra.shared) || [];
  const ice = (shared.length && store.icebreakers.length) ? store.icebreakers[Math.floor(Math.random() * store.icebreakers.length)] : '';
  [[sockA, sockB], [sockB, sockA]].forEach(([me, other]) => {
    me.data.lastPartner = other.data.identity;
    me.emit('matched', {
      partner: { identity: other.data.identity, ...other.data.profile, country: other.data.country || null },
      scope: extra && extra.scope, shared, icebreaker: ice,
      friend: !!(extra && extra.friend),
    });
  });
  return pid;
}
function relaxLevel(entry){const waited=Date.now()-(entry.since||Date.now());
  return waited>45000?2:waited>20000?1:0}
function tryMatch(entry, alreadyQueued) {
  let best = null, bestScore = -1;
  const relax=Math.max(relaxLevel(entry),0);
  const entrySet=new Set(entry.interests);
  for (const q of queue.slice(0,300)) {
    if (q.socket.id === entry.socket.id) continue;
    if (!q.socket.connected || pairOf.has(q.socket.id)) continue;
    if (!compatible(entry, q, Math.max(relax,relaxLevel(q)))) continue;
    const shared = q.interests.filter(i => entrySet.has(i));
    const score = (isOppositeGender(entry, q) ? 100 : 0) + shared.length * 10 + (entry.scope === q.scope ? 1 : 0);
    if (score > bestScore) { bestScore = score; best = { q, shared }; }
  }
  if (!best) { if(!alreadyQueued) queue.push(entry); return false; }
  queue = queue.filter(q => q.socket.id !== best.q.socket.id && q.socket.id !== entry.socket.id);
  startPair(entry.socket, best.q.socket, { shared: best.shared, scope: entry.scope });
  return true;
}
function adminData() {
  return {
    reports: store.reports.slice(-200).reverse(),
    feedback: (store.feedback||[]).slice(-200).reverse(),
    bans: Object.entries(store.bans).map(([identity, b]) => ({ identity, ...b, strikes: store.strikes[identity] || 0 })),
    protectedDetails: (store.protectedDetails||[]).slice(-200).reverse(),
    appeals: (store.appeals||[]).slice(-200).reverse(),
    helpReports: (store.helpReports||[]).slice(-200).reverse(),
    dangerAlerts: (store.dangerAlerts||[]).slice(-100).reverse(),
    sponsor: store.sponsor || { enabled:false },
    transparency: transparencyData(),
    bannedWords: store.bannedWords, icebreakers: store.icebreakers,
    notice: store.notice, autoBanThreshold: store.autoBanThreshold,
    stats: { ...store.stats, online: onlineCount(), waiting: queue.length, activeChats: pairs.size,
      offlineQueued: Object.values(store.offlineMessages || {}).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0) },
  };
}

// Waiting a while? Opposite-gender preference falls back to whoever is available
// after GENDER_FALLBACK_MS; language relaxes at 20s, scope at 45s.
// Blocks and quiet zone are never relaxed. A queued entry is retried
// when it crosses the gender-fallback wait and when its relax level
// changes; new arrivals always trigger their own match attempt, so
// nobody needs constant rescanning.
setInterval(()=>{
  queue=queue.filter(q=>q.socket.connected&&!pairOf.has(q.socket.id));
  for(const entry of [...queue]){
    if(pairOf.has(entry.socket.id)) continue;
    const lvl=relaxLevel(entry);
    const waited=Date.now()-(entry.since||Date.now());
    if(lvl>0 && entry.relaxNotified!==lvl){entry.relaxNotified=lvl;
      entry.socket.emit('waiting-relaxed',{level:lvl,online:onlineCount()});}
    const fallbackDue=waited>=GENDER_FALLBACK_MS && !entry.genderFallbackTried;
    if(fallbackDue || (lvl>0 && entry.lastRelaxTried!==lvl)){
      if(fallbackDue) entry.genderFallbackTried=true;
      entry.lastRelaxTried=lvl;
      tryMatch(entry,true);
    }
  }
},1000);
// IP rate limits (connections / hello / find)
const ipHits=new Map();
function ipOf(socket){const h=socket.handshake.headers||{};
  if(config.trustProxy&&h['x-forwarded-for']){
    // Last entry is added by our proxy; earlier entries can be spoofed.
    const parts=String(h['x-forwarded-for']).split(',').map(x=>x.trim()).filter(Boolean);
    if(parts.length) return parts[parts.length-1];
  }
  return String(socket.handshake.address||'unknown').replace(/^::ffff:/,'');}
function formRate(socket,kind,limit,windowMs){
  return ipRate(socket,'form:'+kind,limit,windowMs) &&
    (!socket.data.identity || ipRate({handshake:{headers:{},address:socket.data.identity}},'fid:'+kind,limit,windowMs));
}
function ipRate(socket,kind,limit,windowMs){
  const key=kind+':'+hashSig(ipOf(socket)); const now=Date.now();
  const arr=(ipHits.get(key)||[]).filter(t=>now-t<windowMs);
  arr.push(now); ipHits.set(key,arr);
  if(ipHits.size>5000){for(const [k,v] of ipHits) if(!v.length||now-v[v.length-1]>3600000) ipHits.delete(k);}
  return arr.length<=limit;
}
const adminAttempts=new Map();
async function verifyTurnstile(token,ip){
  if(!config.turnstileSecret) return true;
  if(!token) return false;
  try{
    const body=new URLSearchParams({secret:config.turnstileSecret,response:String(token).slice(0,2048),remoteip:ip||''});
    const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body});
    const j=await r.json(); return !!j.success;
  }catch(e){ return false; }
}
const NUM_NAMES=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
function makeCaptcha(socket){
  const a=2+Math.floor(Math.random()*7), b=2+Math.floor(Math.random()*7);
  socket.data.captchaAnswer=a+b; socket.data.captchaExp=Date.now()+10*60000; socket.data.captchaTries=0;
  return { q: NUM_NAMES[a]+' + '+NUM_NAMES[b]+' =', id: crypto.randomBytes(6).toString('hex') };
}
io.on('connection', (socket) => {
  if(!ipRate(socket,'conn',60,60000)){socket.emit('rate-limited');socket.disconnect(true);return}
  socket.data.identity = null;
  socket.data.country = countryFromHeaders(socket.handshake.headers);
  socket.data.profile = cleanProfile({});
  socket.data.msgTimes = [];
  broadcastOnline();

  socket.on('hello', (data) => {
    data = data || {};
    if(!ipRate(socket,'hello',30,60000)){socket.emit('rate-limited');return}
    const identity = String(data.identity || '').slice(0, 80);
    if (!identity) return;
    // Public ID + secret token: partners only ever see the public ID.
    // First hello binds sha256(secret); later hellos must match it, so
    // knowing someone's public ID is not enough to impersonate them.
    const secret=String(data.secret||'');
    if(secret.length<16){socket.emit('identity-error',{message:'Please refresh WeStrangers to update your secure identity.'});return}
    const secretHash=crypto.createHash('sha256').update(secret).digest('hex');
    if(store.identitySecrets[identity] && store.identitySecrets[identity]!==secretHash){
      socket.emit('identity-error',{message:'This identity is protected by a secret code. Restore your backup code, or clear site data to start fresh.'});return}
    if(!store.identitySecrets[identity]){store.identitySecrets[identity]=secretHash;save()}
    socket.data.signals={ip:hashSig(ipOf(socket)),device:hashSig(String(data.device||'').slice(0,200))};
    identitySignals.set(identity,socket.data.signals);
    if (isBanned(identity)) { socket.emit('banned', banPayload(identity)); return; }
    socket.data.identity = identity;
    if (!socket.data.country) socket.data.country = countryFromHint(data.hint);
    socket.data.profile = cleanProfile(data.profile);
    if (!socketsByIdentity.has(identity)) socketsByIdentity.set(identity, new Set());
    socketsByIdentity.get(identity).add(socket);
    const claimedFriends = [...new Set((data.friends || []).map(f => String(f).slice(0, 80)))]
      .filter(fid => fid && fid !== identity).slice(0, 100);
    claimedFriends.forEach(fid => {
      if (!watchers.has(fid)) watchers.set(fid, new Set());
      watchers.get(fid).add(socket);
    });
    // Friendships live in each browser; the server only remembers each
    // side's claimed list so an offline message can require BOTH sides
    // to list each other (friends only, never arbitrary identities).
    store.friendClaims[identity] = claimedFriends;
    rebuildFriendLinks(identity); save();
    const friendsOnline = (data.friends || []).filter(fid => {
      const s = socketsByIdentity.get(fid); return s && s.size > 0;
    });
    socket.data.identitySeenAt=Date.now(); store.identitySeen[identity]=Date.now();
    const cap=makeCaptcha(socket);
    socket.emit('hello-ok', { online: onlineCount(), friendsOnline, country: socket.data.country || null,
      captcha: cap, ...publicSettings() });
    notifyWatchers(identity, true, socket.data.profile, socket.data.country);
    broadcastOnline();
    deliverOffline(identity); // friend messages sent while offline arrive now
  });

  socket.on('profile', (p) => { socket.data.profile = cleanProfile(p); });

  socket.on('find', async (data) => {
    if(!ipRate(socket,'find',20,60000)){socket.emit('rate-limited');return}
    if(config.turnstileSecret && !socket.data.turnstileOk){
      const ok=await verifyTurnstile(data&&data.turnstile,ipOf(socket));
      if(!ok){socket.emit('captcha',{...makeCaptcha(socket),turnstile:true});return}
      socket.data.turnstileOk=true;
    }
    if (!socket.data.identity) return;
    if (!socket.data.captchaOk) {
      const ans = Number(data && data.captcha);
      socket.data.captchaTries=(socket.data.captchaTries||0)+1;
      if (!socket.data.captchaAnswer || Date.now()>(socket.data.captchaExp||0) ||
          socket.data.captchaTries>5 || ans !== socket.data.captchaAnswer) {
        socket.emit('captcha', makeCaptcha(socket)); return;
      }
      socket.data.captchaOk = true; socket.data.captchaAnswer=null;
    }
    if (isBanned(socket.data.identity)) { socket.emit('banned', banPayload(socket.data.identity)); return; }
    if (data && data.profile) socket.data.profile = cleanProfile(data.profile);
    endPair(socket, 'next');
    queue = queue.filter(q => q.socket.id !== socket.id);
    const entry = {
      socket, identity: socket.data.identity, profile: socket.data.profile,
      scope: data && data.scope === 'world' ? 'world' : 'bd',
      interests: Array.isArray(data && data.interests) ? data.interests.slice(0, 6).map(String) : [], since: Date.now(), relaxNotified: 0,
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
    const pair0 = pairs.get(pairOf.get(socket.id));
    const isFriendChat = !!(pair0 && pair0.friend);
    const combined=(now-(socket.data.lastTextAt||0)<30000&&socket.data.lastText)?socket.data.lastText+' '+text:text;
    socket.data.lastText=text; socket.data.lastTextAt=now;
    const prot = protectedHit(text)||protectedHit(combined);
    const contact = prot ? 'protected' : (contactKind(text, isFriendChat)||contactKind(combined, isFriendChat));
    const bad = bannedWordIn(text)||bannedWordIn(combined);
    if (bad || contact) {
      store.stats.blocked = (store.stats.blocked || 0) + 1; save();
      const autoBanned = addStrike(socket.data.identity, bad ? 'banned words' : 'sharing private details');
      socket.emit('message-blocked', {
        kind: bad ? 'banned' : contact,
        message: bad ? 'That word is not allowed here. Please keep it kind.'
          : contact === 'phone' ? 'Phone numbers cannot be shared here.'
          : contact === 'protected' ? 'That detail is protected and cannot be shared.'
          : 'Links and socials stay private in stranger chats.',
        strikes: store.strikes[socket.data.identity] || 0,
      });
      if (autoBanned) socket.emit('banned', banPayload(socket.data.identity, 'You have been banned for repeated rule breaking.'));
      return;
    }
    if (dangerHit(text)) {
      if (!Array.isArray(store.dangerAlerts)) store.dangerAlerts = [];
      store.dangerAlerts.push({ id: crypto.randomUUID(), at: Date.now(), identity: socket.data.identity,
        name: socket.data.profile.nickname, text: text.slice(0, 300) });
      if (store.dangerAlerts.length > 500) store.dangerAlerts = store.dangerAlerts.slice(-500);
      save(); addStrike(socket.data.identity, 'danger alerts');
    }
    store.stats.messages++; save();
    const msg = {
      id: String(data.id || crypto.randomUUID()).slice(0, 60),
      text, at: now,
      replyTo: data.replyTo ? { id: String(data.replyTo.id).slice(0, 60), text: String(data.replyTo.text || '').slice(0, 140), mine: !!data.replyTo.mine } : null,
    };
    { const pr=pairs.get(pairOf.get(socket.id));
      if(pr){pr.history.push({from:socket.data.profile.nickname,text:text.slice(0,300),at:now,mineId:socket.data.identity});
        pr.history=pr.history.slice(-12);} }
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
    const pair0 = pairs.get(pairOf.get(socket.id));
    const contact = protectedHit(text) ? 'protected' : contactKind(text, !!(pair0 && pair0.friend));
    ack({
      seq: data && data.seq,
      bad: !!bannedWordIn(text), contact,
      selfHarm: SELF_HARM.some(w => low.includes(w)),
    });
  });

  socket.on('typing', (v) => { const p = partnerOf(socket); if (p) p.emit('typing', !!v); });
  socket.on('seen', () => { const p = partnerOf(socket); if (p) p.emit('seen'); });
  socket.on('reaction', (data) => {
    const p = partnerOf(socket);
    if (p && data) p.emit('reaction', { id: String(data.id).slice(0, 60), emoji: ['❤️','😂','😮','😢','👍','🔥','🥺','💗'].includes(data.emoji)?data.emoji:'❤️' });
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
        startPair(a, b, { scope: socket.data.scope || 'bd', shared: [], friend: !!pair.friend });
      }
      return;
    }
    const targetId = socket.data.lastPartner;
    if (!targetId || pairOf.has(socket.id)) return;
    if(!ipRate(socket,'talkagain',10,60000))return;
    const set = socketsByIdentity.get(targetId);
    if (!set || !set.size) { socket.emit('talk-again-gone'); return; }
    const inviteId=crypto.randomUUID();
    pendingTalkAgain.set(inviteId,{from:socket,fromId:socket.data.identity,toId:targetId,exp:Date.now()+60000});
    setTimeout(()=>pendingTalkAgain.delete(inviteId),60000);
    [...set].forEach(x=>x.emit('talk-again-invite',{inviteId,from:socket.data.identity,profile:socket.data.profile}));
  });
  socket.on('talk-again-accept', (data) => {
    const inv=pendingTalkAgain.get(data&&data.inviteId);
    if(!inv||inv.exp<Date.now()||inv.toId!==socket.data.identity) return;
    pendingTalkAgain.delete(data.inviteId);
    const other=inv.from;
    if(!other.connected||pairOf.has(socket.id)||pairOf.has(other.id))return; // never cut a live chat
    if(isBanned(socket.data.identity)||isBanned(other.data.identity))return;
    queue=queue.filter(q=>q.socket.id!==socket.id&&q.socket.id!==other.id);
    startPair(socket, other, { scope: 'bd', shared: [] });
  });

  socket.on('report', (data) => {
    const partner = partnerOf(socket);
    const reportedId = (partner && partner.data.identity) || socket.data.lastPartner;
    if (!reportedId) return;
    const reasons = ['Spam, ads or selling', 'Bot or AI', 'Abuse or harassment', 'Underage or unsafe', 'Sexual content', 'Other'];
    const reason = reasons.includes(data && data.reason) ? data.reason : 'Other';
    if(!socket.data.identity||reportedId===socket.data.identity)return;
    if(!formRate(socket,'report',10,3600000)){socket.emit('report-done');return}
    const markKey=socket.data.identity+'|'+reportedId;
    const prevMark=store.reportMarks[markKey];
    if(prevMark&&Date.now()-prevMark.at<86400000){socket.emit('report-done');return} // dedupe 24h
    store.reportMarks[markKey]={at:Date.now()};
    const pairCtx=pairs.get(pairOf.get(socket.id));
    store.reports.push({
      id: crypto.randomUUID(), at: Date.now(),
      reporter: socket.data.identity, reported: reportedId,
      reportedName: partner ? partner.data.profile.nickname : '', reason,
      // Last messages of THIS chat only, so admin can judge the report.
      // Disclosed in Privacy/Terms; unreported chats are never stored.
      context: pairCtx ? pairCtx.history.slice(-10).map(m=>({from:m.from,text:m.text,at:m.at})) : [],
    });
    if (store.reports.length > 500) store.reports = store.reports.slice(-500);
    save();
    recentPairBlocks.add([socket.data.identity, reportedId].sort().join('|'));
    socket.emit('report-done');
    // Strike only on corroboration: every 2 distinct reporters in 24h.
    const distinct=new Set(Object.keys(store.reportMarks)
      .filter(k=>k.endsWith('|'+reportedId)&&Date.now()-store.reportMarks[k].at<86400000)
      .map(k=>k.split('|')[0])).size;
    if(distinct>=2&&distinct%2===0) addStrike(reportedId, 'reports');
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
    if(!ipRate(socket,'freq',20,60000))return;
    const partner = partnerOf(socket);
    if (!partner) return;
    partner.emit('friend-request', { from: socket.data.identity, profile: socket.data.profile, country: socket.data.country || null });
    socket.emit('friend-request-sent');
  });
  socket.on('friend-response', (data) => {
    const partner = partnerOf(socket);
    if (!partner) return;
    if (data && data.accept) {
      const pr = pairs.get(pairOf.get(socket.id)); if (pr) pr.friend = true;
      linkFriends(socket.data.identity, partner.data.identity); save();
      socket.emit('friend-added', { identity: partner.data.identity, ...partner.data.profile, country: partner.data.country || null });
      partner.emit('friend-added', { identity: socket.data.identity, ...socket.data.profile, country: socket.data.country || null });
    } else partner.emit('friend-declined');
  });
  socket.on('friend-remove', (data) => {
    if (!socket.data.identity || !data || !data.to) return;
    const to = String(data.to).slice(0, 80);
    unlinkFriends(socket.data.identity, to); save();
    // stop presence watching both ways
    const w1 = watchers.get(to); if (w1) w1.delete(socket);
    const theirs = socketsByIdentity.get(to);
    if (theirs) theirs.forEach(s => {
      const w2 = watchers.get(socket.data.identity); if (w2) w2.delete(s);
      s.emit('friend-removed', { identity: socket.data.identity });
    });
  });
  socket.on('friend-invite', (data) => {
    const toId = String((data && data.to) || '');
    if(!socket.data.identity||!mutualFriends(socket.data.identity,toId)){socket.emit('invite-offline');return}
    if(pairOf.has(socket.id)||!ipRate(socket,'invite',20,60000))return;
    const set = socketsByIdentity.get(toId);
    if (!set || !set.size) { socket.emit('invite-offline'); return; }
    const inviteId = crypto.randomUUID();
    pendingInvites.set(inviteId, { from: socket, toIdentity: toId });
    [...set].forEach(s => s.emit('friend-invite', { inviteId, from: socket.data.identity, profile: socket.data.profile, country: socket.data.country || null }));
    socket.emit('invite-sent');
    setTimeout(() => pendingInvites.delete(inviteId), 60000);
  });
  socket.on('invite-response', (data) => {
    const inv = pendingInvites.get(data && data.inviteId);
    if (!inv || inv.toIdentity!==socket.data.identity || !inv.from.connected) return;
    pendingInvites.delete(data.inviteId);
    if (!data.accept) { inv.from.emit('invite-declined'); return; }
    endPair(socket, 'next'); endPair(inv.from, 'next');
    queue = queue.filter(q => q.socket.id !== socket.id && q.socket.id !== inv.from.id);
    startPair(inv.from, socket, { friend: true, scope: 'bd', shared: [] });
  });

  // Message a friend who may be offline: queued on the server and
  // delivered when they next open WeStrangers (deleted on their ack,
  // or after 7 days). Friends only — both sides must list each other.
  socket.on('friend-message', (data) => {
    const fail = (message) => socket.emit('friend-message-error',
      { id: data && String(data.id || '').slice(0, 60), message });
    if (!socket.data.identity || !data) return;
    const to = String(data.to || '').slice(0, 80);
    const text = String(data.text || '').slice(0, config.maxMessageLength).trim();
    if (!to || to === socket.data.identity || !text) return;
    if (isBanned(socket.data.identity) || isBanned(to)) { fail('This message could not be sent.'); return; }
    if (!mutualFriends(socket.data.identity, to)) {
      fail('Offline messages are for friends only. Your friend may need to open WeStrangers once so the friendship is recognised.');
      return;
    }
    if ((store.blocks[to] || []).includes(socket.data.identity)) { fail('This message could not be sent.'); return; }
    const now = Date.now();
    socket.data.msgTimes = socket.data.msgTimes.filter(t => now - t < config.rateWindowMs);
    if (socket.data.msgTimes.length >= config.rateBurst) { fail('Slow down a little 🐢'); return; }
    socket.data.msgTimes.push(now);
    // Same safety filter as a live friend chat: banned words, protected
    // details and phone numbers never send; links/socials are allowed.
    const prot = protectedHit(text);
    const contact = prot ? 'protected' : contactKind(text, true);
    const bad = bannedWordIn(text);
    if (bad || contact) {
      store.stats.blocked = (store.stats.blocked || 0) + 1; save();
      const autoBanned = addStrike(socket.data.identity, bad ? 'banned words' : 'sharing private details');
      fail(bad ? 'That word is not allowed here. Please keep it kind.'
        : contact === 'phone' ? 'Phone numbers cannot be shared here.'
        : 'That detail is protected and cannot be shared.');
      if (autoBanned) socket.emit('banned', banPayload(socket.data.identity, 'You have been banned for repeated rule breaking.'));
      return;
    }
    pruneOffline();
    const queueFor = store.offlineMessages[to] || [];
    if (queueFor.length >= OFFLINE_MAX_PER_RECIPIENT ||
        queueFor.filter(m => m.from === socket.data.identity).length >= OFFLINE_MAX_PER_PAIR) {
      fail('Their inbox is full right now. Try again after they come online.');
      return;
    }
    if (dangerHit(text)) {
      if (!Array.isArray(store.dangerAlerts)) store.dangerAlerts = [];
      store.dangerAlerts.push({ id: crypto.randomUUID(), at: now, identity: socket.data.identity,
        name: socket.data.profile.nickname, text: text.slice(0, 300) });
      if (store.dangerAlerts.length > 500) store.dangerAlerts = store.dangerAlerts.slice(-500);
      addStrike(socket.data.identity, 'danger alerts');
    }
    const msg = {
      id: String(data.id || crypto.randomUUID()).slice(0, 60),
      from: socket.data.identity,
      profile: { nickname: socket.data.profile.nickname, avatar: socket.data.profile.avatar },
      country: socket.data.country || null,
      text, at: now, expiresAt: now + OFFLINE_TTL_MS,
    };
    if (!Array.isArray(store.offlineMessages[to])) store.offlineMessages[to] = [];
    store.offlineMessages[to].push(msg);
    store.stats.messages++; save();
    const deliveredNow = deliverOffline(to) > 0;
    socket.emit('friend-message-sent', { id: msg.id, to, queued: !deliveredNow });
    const low = text.toLowerCase();
    if (SELF_HARM.some(w => low.includes(w))) socket.emit('selfharm-popup');
  });
  socket.on('offline-messages-ack', (data) => {
    if (!socket.data.identity || !data || !Array.isArray(data.ids)) return;
    const ids = new Set(data.ids.map(x => String(x).slice(0, 60)).slice(0, 100));
    const list = store.offlineMessages[socket.data.identity] || [];
    const kept = list.filter(m => !ids.has(m.id));
    if (kept.length) store.offlineMessages[socket.data.identity] = kept;
    else delete store.offlineMessages[socket.data.identity];
    if (kept.length !== list.length) save();
  });

  socket.on('protect-submit', (data) => {
    data = data || {};
    if(!socket.data.identity){socket.emit('protect-done',{ok:false,message:'Please open WeStrangers home first, then try again.'});return}
    if(!formRate(socket,'protect',5,3600000)){socket.emit('protect-done',{ok:false,message:'Too many requests. Try again later.'});return}
    const detail = String(data.detail || '').trim().slice(0, 80);
    const norm = normDetail(detail);
    const digits=detail.replace(/\D/g,'');
    const looksPhone=/^(\+?8801[3-9]\d{8}|01[3-9]\d{8}|\+\d{10,15})$/.test(detail.replace(/[\s\-().]/g,''));
    const looksHandle=/^@?[a-z0-9_.]{5,30}$/i.test(detail);
    if (!looksPhone && !looksHandle) { socket.emit('protect-done', { ok:false, message:'Enter an exact phone number or username to protect.' }); return; }
    if((store.protectedDetails||[]).filter(p=>p.identity===socket.data.identity).length>=5){
      socket.emit('protect-done',{ok:false,message:'You can protect up to 5 details.'});return}
    if (!Array.isArray(store.protectedDetails)) store.protectedDetails = [];
    if (!store.protectedDetails.some(p => p.norm === norm)) {
      store.protectedDetails.push({ id: crypto.randomUUID(), at: Date.now(), detail, norm,
        kind: String(data.kind || 'detail').slice(0, 30), identity: socket.data.identity || '',
        contact: String(data.contact || '').trim().slice(0, 120) });
      save();
    }
    socket.emit('protect-done', { ok:true });
  });
  socket.on('appeal-submit', (data) => {
    data = data || {};
    if(!formRate(socket,'appeal',5,3600000))return;
    const message = String(data.message || '').trim().slice(0, 1500);
    if (message.length < 3) return;
    if (!Array.isArray(store.appeals)) store.appeals = [];
    store.appeals.push({ id: crypto.randomUUID(), at: Date.now(),
      banId: String(data.banId || '').trim().slice(0, 40), message,
      contact: String(data.contact || '').trim().slice(0, 120), identity: socket.data.identity || '' });
    store.stats.appeals = (store.stats.appeals || 0) + 1; save();
    socket.emit('appeal-done');
  });
  socket.on('help-report', (data) => {
    data = data || {};
    if(!formRate(socket,'help',5,3600000))return;
    const message = String(data.message || '').trim().slice(0, 1500);
    if (message.length < 3) return;
    if (!Array.isArray(store.helpReports)) store.helpReports = [];
    store.helpReports.push({ id: crypto.randomUUID(), at: Date.now(),
      when: String(data.when || '').trim().slice(0, 80), message,
      contact: String(data.contact || '').trim().slice(0, 120), identity: socket.data.identity || '' });
    save(); socket.emit('help-report-done');
  });
  socket.on('transparency', () => socket.emit('transparency-data', transparencyData()));

  socket.on('feedback', (data) => {
    data = data || {};
    if(!formRate(socket,'feedback',10,3600000))return;
    const message = String(data.message || '').trim().slice(0, 1500);
    if (message.length < 3) return;
    const cats = ['Idea', 'Bug', 'Wrongly blocked', 'Safety', 'Other'];
    if (!Array.isArray(store.feedback)) store.feedback = [];
    store.feedback.push({
      id: crypto.randomUUID(), at: Date.now(),
      category: cats.includes(data.category) ? data.category : 'Other',
      message, contact: String(data.contact || '').trim().slice(0, 120),
      identity: socket.data.identity || '',
    });
    if (store.feedback.length > 500) store.feedback = store.feedback.slice(-500);
    save();
    socket.emit('feedback-done');
  });

  socket.on('rating', (data) => {
    if(!formRate(socket,'rating',10,3600000))return;
    const stars = Math.max(1, Math.min(5, Number(data && data.stars) || 0));
    if (stars) { store.stats.ratings++; store.stats.ratingSum += stars; save(); }
  });

  socket.on('admin-login', (data) => {
    if(!config.adminPassword||config.adminPassword==='change-me'){
      socket.emit('admin-denied',{locked:true,minutes:0,notConfigured:true});return}
    const key=hashSig(ipOf(socket)); const now=Date.now();
    const rec=adminAttempts.get(key)||{fails:0,lockedUntil:0};
    if(rec.lockedUntil>now){socket.emit('admin-denied',{locked:true,minutes:Math.ceil((rec.lockedUntil-now)/60000)});return}
    const given=Buffer.from(String((data&&data.password)||''));
    const expected=Buffer.from(String(config.adminPassword||''));
    const ok=given.length===expected.length && crypto.timingSafeEqual(given,expected);
    if (ok) {
      adminAttempts.delete(key);
      socket.data.isAdmin = true;
      socket.emit('admin-ok', adminData());
    } else {
      rec.fails=(rec.fails||0)+1;
      if(rec.fails>=5){rec.lockedUntil=now+15*60000;rec.fails=0}
      adminAttempts.set(key,rec);
      socket.emit('admin-denied',{locked:rec.lockedUntil>now,minutes:rec.lockedUntil>now?15:0});
    }
  });
  socket.on('admin-logout', () => { socket.data.isAdmin = false; });
  socket.on('admin-action', (data) => {
    if (!socket.data.isAdmin || !data) return;
    const t = data.type; // 'refresh' = no change, just re-send admin-data below
    if (t === 'ban' && data.identity) {
      makeBan(data.identity, String(data.reason || 'Banned by admin'), false);
      kickIdentity(data.identity, 'You have been banned from WeStrangers.');
    } else if (t === 'unban' && data.identity) {
      delete store.bans[data.identity]; store.strikes[data.identity] = 0; save();
    } else if (t === 'clear-report' && data.id) {
      store.reports = store.reports.filter(r => r.id !== data.id); save();
    } else if (t === 'clear-feedback' && data.id) {
      store.feedback = (store.feedback || []).filter(f => f.id !== data.id); save();
    } else if (t === 'clear-protected' && data.id) {
      store.protectedDetails = (store.protectedDetails||[]).filter(p => p.id !== data.id); save();
    } else if (t === 'clear-appeal' && data.id) {
      store.appeals = (store.appeals||[]).filter(p => p.id !== data.id); save();
    } else if (t === 'clear-help-report' && data.id) {
      store.helpReports = (store.helpReports||[]).filter(p => p.id !== data.id); save();
    } else if (t === 'clear-danger' && data.id) {
      store.dangerAlerts = (store.dangerAlerts||[]).filter(p => p.id !== data.id); save();
    } else if (t === 'save-settings') {
      if (Array.isArray(data.bannedWords)) store.bannedWords = data.bannedWords.map(w => String(w).trim().toLowerCase()).filter(Boolean).slice(0, 500);
      if (Array.isArray(data.icebreakers)) store.icebreakers = data.icebreakers.map(w => String(w).trim()).filter(Boolean).slice(0, 100);
      if (typeof data.notice === 'string') store.notice = data.notice.slice(0, 200);
      if (Number.isFinite(Number(data.autoBanThreshold))) store.autoBanThreshold = Math.max(0, Math.min(100, Number(data.autoBanThreshold)));
      if (data.sponsor && typeof data.sponsor === 'object') store.sponsor = {
        enabled: !!data.sponsor.enabled, title: String(data.sponsor.title||'').slice(0,80),
        text: String(data.sponsor.text||'').slice(0,200),
        url: /^https:\/\//.test(String(data.sponsor.url||'')) ? String(data.sponsor.url).slice(0,300) : '',
        image: cleanSponsorImage(data.sponsor.image),
        button: String(data.sponsor.button||'').slice(0,30) };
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

initDb().finally(()=>server.listen(config.port, () => console.log('WeStrangers listening on port ' + config.port)));
