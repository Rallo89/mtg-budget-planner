# MTG Budget Planner

App personale per collezione, acquisti e budget di Magic: The Gathering.
Specifica completa: [SPEC.md](SPEC.md).

## Stack
- Cloudflare Worker (API, [Hono](https://hono.dev)) + D1 (SQLite) + Cron Triggers
- Interfaccia React servita come static assets dal Worker, installabile come PWA
- Prezzi e stampe da [Scryfall](https://scryfall.com/docs/api)

## Sviluppo locale
```bash
npm install
npm run db:migrate:local
npm run dev          # build + wrangler dev su http://localhost:8787
npm test             # test della logica
npm run test:live    # test contro l'API reale di Scryfall
```

Importi monetari in centesimi di euro.
