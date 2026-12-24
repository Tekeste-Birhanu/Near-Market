# Near Market

Telegram Mini App marketplace for new and used items and whole-house rentals. Buyers browse listings and contact sellers directly.

## Docs

- [Product requirements](docs/PRD.md) | [App flow](docs/APP_FLOW.md) | [Design](docs/DESIGN.md)
- [Architecture](docs/ARCHITECTURE.md) | [Schema](docs/SCHEMA.md) | [API](docs/API.md) | [Tasks](docs/TASKS.md)
- [Agent instructions](AGENTS.md)

## Local setup

Requires Node.js 22.6+, npm 10+, and PostgreSQL.

```sh
npm install
cp .env.example .env
npm run db:generate --workspace=@near-market/server
npm run db:migrate --workspace=@near-market/server
```

Set `DATABASE_URL` and a `SESSION_SECRET` of at least 32 bytes in `.env`. Telegram Mini App authentication also needs at least one bot token. Start the API and client in separate terminals:

```sh
npm run dev --workspace=@near-market/server
npm run dev --workspace=@near-market/client
```

The API runs on port 3001; Vite proxies `/api` to it.

### Environment variables

`.env.example` lists the supported variables. `DATABASE_URL` and `SESSION_SECRET` enable authenticated API use; `SESSION_SECRET` must contain at least 32 bytes. Bot startup is opt-in: set `MARKETPLACE_BOT_ENABLED=true` and provide `MARKETPLACE_BOT_TOKEN` plus an HTTPS `MARKETPLACE_MINI_APP_URL`. The admin bot is configured separately with `ADMIN_BOT_ENABLED=true`, `ADMIN_BOT_TOKEN`, and `ADMIN_MINI_APP_URL`. For the first administrator, set `INITIAL_ADMIN_TELEGRAM_USER_ID` to that operator's numeric Telegram ID; do not commit a real ID.

### Production deployment

The documented deployment uses Vercel for the static client and Render for the API, Telegram bots, and PostgreSQL. `vercel.json` proxies `/api/*` to `https://nearmarket.onrender.com`; update that destination if the Render service URL changes. Set the Marketplace and Admin Mini App URLs to their Vercel URLs (the admin URL includes `?app=admin`). On Render, set `NODE_ENV=production`, `DATABASE_URL`, a 32-byte-or-longer `SESSION_SECRET`, `MARKETPLACE_BOT_ENABLED=true`, `MARKETPLACE_BOT_TOKEN`, `MARKETPLACE_MINI_APP_URL`, `ADMIN_BOT_ENABLED=true`, `ADMIN_BOT_TOKEN`, and `ADMIN_MINI_APP_URL` as applicable. Set `TELEGRAM_BOT_MODE=webhook`, `PUBLIC_APP_URL` to the Render HTTPS origin, and a separate valid secret in `MARKETPLACE_WEBHOOK_SECRET` and `ADMIN_WEBHOOK_SECRET` for each enabled bot. Keep all credentials in provider environment settings, not in the repository.

The backend also supports single-origin hosting: `npm run build` builds the client and server dependencies, and `npm start` serves the built client and API together. The root `npm run deploy` applies Prisma migrations before starting the server. For split Vercel + Render hosting, configure Render's build/start commands to build the root project and start it with migrations; Vercel builds `@near-market/client` using the checked-in `vercel.json` configuration. Live deployment, webhook delivery, and Telegram launch verification remain release checks in `docs/TASKS.md`.

## Checks

```sh
npm test
npm run typecheck
npm run build
```

Database integration tests run separately with `npm run test:db --workspace=@near-market/server` and require a test database.
