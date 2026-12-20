# StrangerBond 💛

**A bond with someone you'll never meet.**
Anonymous text chat — ekjon ochena manusher sathe ekta chhoto, khoniker
conversation. Naam nai, account nai, history nai.
Free te publish korar jonno banano (Render free plan), pore premium e
newa jabe code na bodle.

## Design (v7.0.0 — Aurora Seamless UI
- **Premium look:** sophisticated dark-first design, refined gradients ar subtle
  glass cards, elegant typography/spacing, smooth micro-animations —
  Telegram/iMessage-level polish. Flat 2D accents sudhu minimal (chhoto
  illustration + clean flat logo, kono cartoon/sticker look na).
- **Logo:** duita clean gradient chat bubble, majhkhane chhoto spark.
- Dark theme default, Light mode o premium ivory.
- **Responsive:** phone e mobile-first; laptop e centered wide layout
  (home two-column hero, chat majhkhane ~760px column).
- **Seen** label ekdom nijer last message er thik niche, ar typing
  indicator e gradient dots + shimmer text.

## Ki ki ache
- **Find my stranger** → house rules → random stranger er sathe pair
- **Bangladesh only / Anywhere on Earth** toggle, **Bond over interests**
- Swipe kore reply, reply preview, quoted threaded reply
- Long-press reaction (❤️😂😮😢👍🔥), emoji picker, typing animation
- Seen ticks, Next → Leave? confirm, End / Report / Block menu
- Chat download, sound on/off, dark/light theme
- Practice partner (demo) — real stranger na pele ~7 second e auto,
  PRACTICE tag soho; home thekeo direct test kora jay
- Message limit 500 character + spam rate limit

## Free te publish korar step (Banglish)

### Step 1: GitHub e upload
1. github.com e account kholo (na thakle).
2. Uporer dan dike **+** → **New repository** → naam dao `strangerbond` → **Create repository**.
3. **uploading an existing file** link e click kore ei folder er sob file drag kore dao
   (`server.js`, `package.json`, `render.yaml`, `README.md`, ar `public` folder ta).
   ⚠️ `node_modules` folder upload korar dorkar nai.
4. **Commit changes** chap dao.

### Step 2: Render e free web service
1. render.com e jao → **Get Started** → GitHub diye sign up / login koro.
2. Dashboard e **New +** → **Web Service**.
3. Tomar `strangerbond` repository ta select kore **Connect** koro.
4. Settings:
   - **Name:** `strangerbond` (eta diyei link hobe)
   - **Region:** Singapore (kache, fast hobe)
   - **Branch:** `main`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type / Plan:** **Free**
5. **Create Web Service** chap dao. 2-5 minute lagbe build hote.
6. Upor e link paba, jemon: `https://strangerbond.onrender.com` — eitai tomar website! 🎉

### Free plan er kotha mone rekho
- Keu na ele free server ghumiye jay. Prothom visitor ele jagte 30-60 second lagte pare — eta normal.
- Ekbare onek manush ele slow hote pare. Shurur jonno perfect.
- Pore manush barle Render er paid plan e upgrade korlei hobe, code bodlate hobe na.

## Nijer computer e chalate chaile
```
npm install
npm start
```
Tarpor browser e `http://localhost:3000` kholo. Duita tab khulle duijon stranger hishebe test korte parba.

## Free theke Premium e newa (pore chaile, code bodlate hobe na)

Website ta emon vabe banano je **ekhon free te cholbe, pore premium e neya jabe
kono code rewrite charai.** Sob setting environment variable diye control hoy
(`config.js` + `.env.example` dekho).

### Level 1 — Free (ekhon)
Render Free plan. Server ghumiye jay, prothom visitor ele 30-60 second lagte pare.

### Level 2 — Render Paid instance (manush barle)
1. Render Dashboard → tomar service → **Settings** → **Instance Type** → paid plan select koro.
2. Save. Bas — server ar ghumabe na, speed o barbe. **Code e haat dite hobe na.**

### Level 3 — Nijer domain (jemon strangerbond.com)
1. Domain kino (Namecheap/Cloudflare theke, bochore ~$10).
2. Render → service → **Settings → Custom Domains** → domain add koro.
3. Domain er DNS e Render er deya record boshao. HTTPS (tola chinho) Render free tei diye dey.

### Level 4 — Onek beshi manush (multi-instance)
Jokhon ek server e hobe na, tokhon 2+ instance chalate hobe. Tokhon:
1. Ekta Redis nao (Upstash free diye shuru, pore paid).
2. Render → **Environment** e `REDIS_URL` boshao.
3. `server.js` er vitore "PREMIUM / SCALE-UP" lekha jaygay comment kora
   Redis adapter block ta uncomment koro, ar package install koro:
   `npm install @socket.io/redis-adapter redis`
4. Waiting queue ta tokhon Redis e nite hobe (server.js e note deya ache) —
   eta ekmatro chhoto code change, baki sob ek thakbe.

### Setting bodlano (code na chhuye)
Render → **Environment** e egula bosalei hobe:
- `MAX_MESSAGE_LENGTH` — message koto boro hote parbe (default 500)
- `RATE_BURST` / `RATE_MIN_GAP_MS` — spam limit koto kora hobe
