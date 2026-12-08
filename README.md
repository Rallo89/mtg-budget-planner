# MTG Budget Planner

App personale per collezione, acquisti e budget di Magic: The Gathering.
Specifica completa: [SPEC.md](SPEC.md).

## Stack
- Cloudflare Worker (API, [Hono](https://hono.dev)) + D1 (SQLite), piano gratuito
- Interfaccia React servita come static assets dal Worker, installabile come PWA
- Prezzi e stampe da [Scryfall](https://scryfall.com/docs/api): interrogato dal browser
  (import) e da GitHub Actions (prezzi giornalieri, `.github/workflows/prices.yml`)

## Sviluppo locale
```bash
npm install
npm run db:migrate:local
npm run dev          # build + wrangler dev su http://localhost:8787
npm test             # test della logica (anche SQL, su SQLite in memoria)
npm run prices:local # aggiorna i prezzi del database locale (trend Scryfall + minimo Cardmarket)
npm run test:live    # test contro l'API reale di Scryfall
```

Importi monetari in centesimi di euro.
