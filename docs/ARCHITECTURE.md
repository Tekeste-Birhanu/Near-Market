# Architecture

## 1. Overview

- **Application:** Near Market, a Telegram Mini App marketplace.
- **Architecture style:** React Mini Apps and a shared Node.js service that provides a REST API and handles both Telegram bots, backed by PostgreSQL.
- **Deployment target:** The current split deployment serves static Mini Apps from Vercel and the shared REST API and Telegram bots from Render, backed by PostgreSQL. A single-origin Node.js deployment remains supported.
- **Key constraints:** The marketplace bot and separate admin bot run through the same Node.js backend service. Telegram identity data must be validated by the backend before use.

The code implements the marketplace Mini App and shared API, plus the Admin Mini App dashboard, admin listing review/removal, and separate admin bot launch. Verification status is tracked in `TASKS.md`.

## 2. Technology stack

| Area | Choice | Notes |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind CSS | Marketplace Mini App and Admin Mini App UIs; Tailwind CSS is integrated through its Vite plugin. |
| Backend | Node.js + TypeScript + Express | One shared service provides the REST API and handles both bots. |
| Listing uploads | Multer + Sharp | Parse bounded multipart uploads, validate raster image content, normalize orientation, resize, and convert to WebP before storing in PostgreSQL. |
| Package manager | npm workspaces | Manage the `client/` and `server/` packages from the repository root. |
| Telegram bot framework | Telegraf | Separate bot instances for the marketplace bot and admin bot run in the shared backend. |
| Database access | Prisma ORM 7 | Typed database access and schema migrations for PostgreSQL. |
| Database / storage | PostgreSQL | Stores marketplace records and listing image bytes using `bytea`. No external object storage is used in v1. |
| Authentication | Telegram Mini App `initData` | Validate on the backend before trusting user identity or username. |
| Hosting / deployment | Vercel + Render | Vercel serves the static client and proxies `/api/*` to the Render backend. Render hosts the API and both Telegram bots with PostgreSQL. |
| Testing | Vitest, React Testing Library, Supertest | Vitest runs client and server tests; React Testing Library covers client UI and Supertest covers API behavior. |

## 3. System boundaries

```text
Telegram client
  ├── Marketplace bot → Marketplace Mini App ─┐
  └── Admin bot → Admin Mini App ─────────────┤
                  │                            │
                  └── Shared Node.js service ◄─┘
                      ├── REST API
                      ├── Both bot integrations
                      └── Prisma ORM 7 → PostgreSQL
```

The project is kept in one repository with `client/`, `server/`, and `docs/` folders. The `client/` folder contains the Marketplace and Admin Mini Apps and is served statically from Vercel. The `server/` folder contains the REST API and integrations for both bots and runs on Render. Vercel proxies `/api/*` to Render so the browser uses one origin for the Mini App and API. The admin bot launches the Admin Mini App. The backend accesses PostgreSQL through Prisma ORM 7. Telegraf handles bot commands and incoming updates for both bots. The Mini Apps use Telegram's Web App API in the client, while the backend validates Mini App `initData` for authentication.

## 4. Modules and responsibilities

| Module / area | Responsibility | Important dependencies or boundaries |
|---|---|---|
| Marketplace Mini App | Browse, search, filter, post, and manage listings; show seller profiles and contact options. All main pages (Listings, Post, Profile) are kept mounted across bottom-navigation taps using the HTML `hidden` attribute so feed state and scroll position are preserved within a session. | React + TypeScript; accesses data through the shared API. |
| Marketplace bot | Open the Marketplace Mini App and support Telegram-related interactions. | Telegraf instance using the Telegram Bot API; runs in the shared Node.js backend service. |
| Admin Mini App and bot | Provide the same Listings page (with Items and House rentals tabs), Post, and Profile pages as the Marketplace Mini App, plus an admin Dashboard and Users tab; allow admins to remove listings and block or unblock users. | Separate Telegraf instance using the Telegram Bot API; the admin bot launches the Admin Mini App. Both use the shared Node.js backend service. |
| Backend service | Provide the REST API, validate Telegram identity, enforce ownership and admin permissions, validate listing data and images, handle both bots, and coordinate persistence. | Node.js + TypeScript + Express; accesses PostgreSQL through Prisma ORM 7. |
| PostgreSQL | Persist users, listings, and listing image bytes; provide data for admin dashboard totals. | Backend is the only trusted writer. Dashboard totals are derived from stored user and listing data. |

## 5. Repository structure

```text
client/   Marketplace and Admin Mini Apps
server/   REST API, Telegram bots, Prisma schema, and migrations
docs/     Product, flow, design, architecture, schema, and API documentation
```

## 6. Key technical decisions

- **D-01 — Shared TypeScript stack:** Use React + TypeScript for the Mini App and Node.js + TypeScript for the backend, keeping the frontend and backend in one language ecosystem.
- **D-02 — Express API:** Use Express to implement the Node.js API.
- **D-03 — Shared backend for both bots:** The marketplace bot and separate admin bot use the same backend API and PostgreSQL database.
- **D-04 — PostgreSQL-only storage for v1:** Store marketplace records and listing photo bytes in PostgreSQL using `bytea`; calculate admin dashboard totals from stored user and listing data. Do not add a separate object storage service in v1.
- **D-05 — Server-validated Telegram identity:** The backend validates Telegram Mini App `initData` before accepting identity or username data.
- **D-06 — REST API:** Both Mini Apps communicate with the shared backend through a REST API implemented with Express.
- **D-07 — Prisma ORM 7:** Use Prisma ORM 7 for typed database access and PostgreSQL schema migrations.
- **D-08 — Single project repository:** Keep the frontend, backend, and project documentation in one repository under `client/`, `server/`, and `docs/` folders.
- **D-09 — Vite frontend tooling:** Use Vite to build and serve the React + TypeScript Mini Apps.
- **D-10 — Telegraf for bot integrations:** Use Telegraf for both bots in the shared Node.js + TypeScript backend. The React Mini Apps use Telegram's Web App API separately; Telegraf handles bot commands and updates and does not replace the Mini App API.
- **D-11 — Client-side lazy page mounting:** Pages are mounted the first time they are visited instead of all at once. Once mounted, pages use the HTML `hidden` attribute to preserve feed data, search filters, and scroll position across navigation. Pages remain alive in memory for the session lifetime.
- **D-12 — Client image blob cache:** Authenticated listing images are cached in a module-level LRU store (`MAX_CACHE_BYTES = 32 MiB`) keyed by API path. Concurrent requests for the same path are deduplicated to one in-flight fetch. In-flight requests that are invalidated or cleared do not repopulate the cache when they resolve, and new requests for invalidated paths start fresh instead of sharing stale in-flight fetches. Images are loaded lazily when near the viewport using `IntersectionObserver` with a 200px root margin. The cache is cleared on session change/expiry and invalidated on listing deletion. Blob data (not blob URLs) is cached; components still create and revoke `URL.createObjectURL` values on mount/unmount.
- **D-13 — Split static frontend and backend hosting:** Deploy the client to Vercel and keep the API and Telegram bots on Render. Vercel serves the static Mini App and proxies `/api/*` to the Render API so browser requests remain same-origin. Bot Mini App URLs point to Vercel; webhook `PUBLIC_APP_URL` points to Render.

## 7. Data and integration flow

1. A buyer or seller opens the Marketplace Mini App through the marketplace bot.
2. The Mini App exchanges Telegram `initData` for an application access token, then sends that token with API requests.
3. The backend validates `initData` during the exchange, checks authorization on API requests, validates submitted data, and reads or writes PostgreSQL records through Prisma ORM 7.
4. For an admin action, the Admin Mini App sends the request through the same backend; the backend verifies admin permissions before accessing metrics or listings.
5. The backend accepts listing images up to 5 MB each, validates and compresses them, then stores their bytes in PostgreSQL alongside listing metadata.
6. Bot interactions and Telegram notifications are handled by the same Node.js backend service.

## 8. Security

- **Authentication and authorization:** Validate Telegram `initData` on the backend. Enforce seller ownership and admin permissions server-side on every protected operation. After `requireSession` verifies the token, a `requireActiveUser` middleware checks the user's `isBlocked` flag on every authenticated request and returns `403 ACCOUNT_BLOCKED` for blocked users. The session creation endpoint (`POST /auth/session`) also checks `isBlocked` before issuing a token; a blocked user's upsert completes normally but no token is returned.
- **Input and database safety:** Treat Mini App input as untrusted. Validate listing fields, image references, and all state transitions on the backend; enforce critical invariants in PostgreSQL where appropriate. Prisma ORM provides typed, parameterized database access.
- **Errors and logging:** Return clear errors to clients. Never log bot tokens, credentials, or raw authentication data.
- **Sensitive data and secrets:** Supply bot tokens, database credentials, and other environment-specific values through deployment secrets; do not commit real values. Seller phone numbers are returned only on listing details, not feeds or public seller profiles.
- **Initial admin provisioning:** `INITIAL_ADMIN_TELEGRAM_USER_ID` is an optional server-only environment setting. After backend validation of Telegram `initData`, a matching user's database record is granted `isAdmin=true`. The setting does not revoke existing admins when changed or removed. To revoke the configured operator, remove or change the setting and clear the stored role through a trusted operator database action; otherwise the matching ID is granted admin again at the next session. Never accept admin role changes from Mini App requests.
- **Marketplace bot launch:** `/start` and `/app` check whether the initiating user is blocked (by looking up their Telegram user ID in the database). Blocked users receive a suspension message in English and Amharic instead of the Mini App launch button. Unblocked users receive the standard inline button that opens the configured Marketplace Mini App. Bot startup is disabled by default so local API development does not require Telegram credentials.
- **Admin bot launch:** The separate admin bot has its own server-only token and an HTTPS `ADMIN_MINI_APP_URL` targeting `?app=admin`. In development it starts only when `ADMIN_BOT_ENABLED=true`; `/start` and `/app` show the Admin Mini App launch button. `TELEGRAM_BOT_MODE` selects local long polling or production webhooks, with each webhook protected by Telegram's secret token header.

## 9. Cross-cutting requirements

- **API rate limiting:** The initial Express process limit is 100 requests per direct peer IP per 60 seconds (`RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`), returning the API `429` error shape. Rate limiting ignores forwarded IP headers. The limiter is in-memory per process; behind a reverse proxy, requests may share the proxy's peer IP and the host should enforce client-aware limits or provide a verified proxy boundary before release.
- **Background work and external services:** No external image storage service is used in v1. Compress listing images and enforce the 5 MB per-image upload limit.

## 10. Open technical questions

- **Free-tier hosting limits:** Confirm Vercel and Render free-tier availability, usage limits, and cold-start behavior remain acceptable before release. This does not block current development.
