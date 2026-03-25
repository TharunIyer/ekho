# Ekho

A personal meeting transcript processor. Paste a transcript from Apple Voice Memos, get structured meeting notes with action items, decisions, risks, and deadlines. Built as a PWA on Cloudflare Workers.

## What it does

- Paste a meeting transcript → AI extracts structured MOM (Minutes of Meeting)
- Auto-detects meeting type (standup, sales call, 1:1, board meeting, etc.)
- Extracts action items with assignees, priorities, and deadlines
- Identifies decisions, risks, and open questions
- In-app reminders via red dot notification
- Export as text/markdown, share via temporary links
- Pin important meetings, quick-add standalone tasks
- Password-protected, fully private

## Tech stack

- **Runtime**: Cloudflare Workers (Hono framework)
- **Database**: Cloudflare D1 (SQLite)
- **AI**: Claude API (Haiku 3.5) via direct fetch
- **Frontend**: Vanilla JS PWA, no framework
- **Auth**: PBKDF2 password hashing + JWT cookies

## Prerequisites

- Node.js 18+
- A Cloudflare account (free tier works)
- A Claude API key from [console.anthropic.com](https://console.anthropic.com)
- Wrangler CLI: `npm install -g wrangler`

## Setup

### 1. Clone and install

```bash
git clone https://github.com/TharunIyer/ekho.git
cd ekho
npm install
```

### 2. Create the D1 database

```bash
wrangler login
wrangler d1 create ekho-db
```

Copy the `database_id` from the output and update `wrangler.toml`.

### 3. Run the schema migration

```bash
wrangler d1 execute ekho-db --remote --file=./schema.sql
```

### 4. Generate your password hash

Pick a password and run:

```bash
node -e "crypto.subtle.importKey('raw',Buffer.from('YOUR_PASSWORD'),'PBKDF2',false,['deriveBits']).then(k=>crypto.subtle.deriveBits({name:'PBKDF2',salt:Buffer.from('ekho-salt-2026'),iterations:100000,hash:'SHA-256'},k,256)).then(b=>console.log(Buffer.from(b).toString('hex')))"
```

### 5. Set secrets

```bash
wrangler secret put PASSWORD_HASH    # paste the hex hash from step 4
wrangler secret put JWT_SECRET       # any random string (e.g., openssl rand -hex 32)
wrangler secret put ANTHROPIC_API_KEY # your Claude API key
```

### 6. Deploy

```bash
npm run deploy
```

### 7. Custom domain (optional)

In the Cloudflare dashboard: Workers & Pages → ekho → Settings → Domains & Routes → Add Custom Domain.

## Development

```bash
npm run dev
```

Runs locally at `http://localhost:8787`. You'll need a local D1 database:

```bash
wrangler d1 execute ekho-db --local --file=./schema.sql
```

## Project structure

```
ekho/
├── src/
│   ├── index.ts              # Entry point, routes, cron handler
│   ├── types.ts              # TypeScript interfaces
│   ├── middleware/auth.ts     # JWT + PBKDF2 auth
│   ├── routes/
│   │   ├── auth.ts           # Login/logout
│   │   ├── meetings.ts       # Meeting CRUD + AI processing
│   │   └── todos.ts          # Todo CRUD
│   ├── services/
│   │   ├── claude.ts         # Claude API integration + prompts
│   │   └── cron.ts           # Daily todo archival
│   └── db/queries.ts         # D1 query helpers
├── public/
│   ├── index.html            # Login page
│   ├── app.html              # SPA shell
│   ├── js/app.js             # Client-side SPA
│   ├── css/style.css         # Stylesheet
│   ├── manifest.json         # PWA manifest
│   ├── sw.js                 # Service worker
│   └── robots.txt            # Block search engines
├── schema.sql                # Database schema
├── wrangler.toml             # Cloudflare config
└── package.json
```

## Security

- Password hashed with PBKDF2 (100K iterations)
- JWT in HttpOnly/Secure/SameSite=Strict cookies
- Rate limiting on login (5 attempts per 15 min per IP)
- Constant-time password comparison
- CORS restricted to own domains
- Security headers (X-Frame-Options, CSP, X-Robots-Tag)
- robots.txt blocks all crawlers
- Share links use 256-bit cryptographic tokens

## Notes

- Meeting data lives in Cloudflare D1, not in this repo
- The daily cron (6 AM UTC) archives completed todos
- AI auto-detects meeting type and generates tags
- Background processing: transcript submission returns immediately, AI processes async
