import { buildApp } from './app.js';
import { createContext } from './bootstrap.js';

const ctx = await createContext();
const app = await buildApp(ctx, { serveWeb: true });
await app.listen({ port: ctx.config.port, host: '0.0.0.0' });
console.log(`Concierge on ${ctx.config.publicUrl}`);
console.log(`  model: ${ctx.model.name}${ctx.model.name === 'demo' ? ' (no model key set: answers are shown verbatim from the approved guide)' : ''}`);
console.log(`  database: ${ctx.config.databaseUrl ? 'Postgres (DATABASE_URL)' : `embedded PGlite in ${ctx.config.pgliteDir ?? './data/pglite'}`}`);
console.log(`  whatsapp: ${ctx.whatsapp ? 'enabled' : 'not configured (owner inbox only)'}`);
console.log(`  weather: ${ctx.config.weather.provider}`);
