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

## Checks

```sh
npm test
npm run typecheck
npm run build
```

Database integration tests run separately with `npm run test:db --workspace=@near-market/server` and require a test database.
