import { defineConfig } from "vitest/config";

// Test contro l'API reale di Scryfall: `npm run test:live`.
export default defineConfig({ test: { include: ["test/live/**/*.live.ts"] } });
