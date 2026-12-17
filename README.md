# Shortly

**A link shortener with real analytics.** Turn a long URL into a short one, then see who clicked: by day, by where they came from, on what device and from which country. Custom slugs, expiry dates and a QR code for every link.

Built with Node.js, Express 5 and MongoDB.

## Features

- **Short links** with random 7-character codes (62⁷ ≈ 3.5 trillion combinations, collisions retried) or your own slug like `/launch-day`
- **Click analytics:** total clicks, a 30-day daily series (empty days included, ready to chart), top referrers, devices and countries
- **Honest counting:** link-preview bots (WhatsApp, Slack, Facebook, search crawlers) are redirected but not counted
- **No account needed:** creating a link returns a private manage token; only its SHA-256 hash is stored
- **Expiry and deletion:** expired or deleted links answer `410 Gone`
- **QR codes** as PNG for posters and flyers
- **Safe by default:** only `http(s)` targets (no `javascript:`), no links back to the shortener itself, reserved words protected, creation rate-limited per IP
- **Fast redirects:** `302` so browsers don't cache the redirect and skip the count; analytics never block or break a redirect

## Quick start

```bash
git clone https://github.com/emmanuelwemida-beep/shortly.git
cd shortly
npm install
cp .env.example .env
npm run dev
```

```bash
curl -X POST localhost:4300/api/links -H "Content-Type: application/json" \
  -d '{"url":"https://paystack.com/docs/api/","slug":"paystack-docs"}'
```

```json
{
  "link": { "slug": "paystack-docs", "shortUrl": "http://localhost:4300/paystack-docs", "url": "https://paystack.com/docs/api/", "clicks": 0 },
  "manageToken": "sl_4f9c…"
}
```

```bash
curl localhost:4300/api/links/paystack-docs/stats -H "Authorization: Bearer sl_4f9c…"
```

```json
{
  "stats": {
    "totalClicks": 4,
    "last30Days": [{ "day": "2026-12-16", "clicks": 4 }],
    "referrers": [{ "referrer": "twitter.com", "clicks": 2 }, { "referrer": "linkedin.com", "clicks": 1 }, { "referrer": "direct", "clicks": 1 }],
    "devices": [{ "device": "mobile", "clicks": 2 }, { "device": "desktop", "clicks": 2 }],
    "countries": [{ "country": "NG", "clicks": 3 }, { "country": "GH", "clicks": 1 }]
  }
}
```

## API

| Method | Path | Auth | What it does |
|---|---|---|---|
| POST | `/api/links` | none (rate-limited) | Create: `{ url, slug?, expiresAt? }` |
| GET | `/:slug` | none | Redirect and count the click |
| GET | `/api/links/:slug` | manage token | Link details |
| GET | `/api/links/:slug/stats` | manage token | Analytics |
| GET | `/api/links/:slug/qr.png` | none | QR code |
| DELETE | `/api/links/:slug` | manage token | Turn the link off |

## How analytics are stored

Each click is one small document with the fields reports group by already worked out (`day`, referrer host, device, country), plus a running `clicks` counter on the link. Reports are then simple indexed group-bys. Country comes from `CF-IPCountry` (Cloudflare) or `X-Vercel-IP-Country` when the app runs behind one of them.

## Tests

```bash
npm test
```

9 integration tests on a throwaway in-memory MongoDB: slugs, validation, redirects, bot filtering, analytics breakdowns, token checks, expiry, deletion and QR codes.

## Run with Docker

```bash
cp .env.example .env      # fill in your keys
docker compose up --build # the API and a MongoDB, together
```

The image installs production dependencies only, runs as a non-root user and has a health check.

## Production details

- **Request logging:** structured JSON logs (pino). Every request gets an id, returned in the `X-Request-Id` header and in 500 error bodies, so a bug report can be matched to its log line. Authorization headers and webhook signatures are never logged.
- **Fails fast:** the server refuses to start, with a clear message, if a required setting is missing from `.env`.
- **Code quality:** linted with ESLint (`npm run lint`).
- **Graceful shutdown:** on SIGTERM it stops background jobs, finishes open requests and closes the database connection.

## Deploy on Render

**New → Blueprint**, pick this repo, set `MONGODB_URI` and `PUBLIC_BASE_URL` (your Render URL or your own short domain).

## Author

Built by **Wemida Emmanuel Omoniyi**, backend developer (Node.js, Express, MongoDB).

- Case study: https://wemida-emmanuel.vercel.app/projects/shortly
- Portfolio: https://wemida-emmanuel.vercel.app
- GitHub: https://github.com/emmanuelwemida-beep
- Email: darewemida@gmail.com

## License

MIT © Wemida Emmanuel Omoniyi
