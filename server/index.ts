import { buildApp } from './app.js';
import { createContext } from './bootstrap.js';

const ctx = await createContext();

// First boot on a fresh database: create the Coillemore property and the owner login from
// SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD (no default password outside local development).
const hasProperty = await ctx.db.one('select 1 from properties limit 1');
if (!hasProperty && process.env.SEED_OWNER_EMAIL && process.env.SEED_OWNER_PASSWORD) {
  const { seedDemo } = await import('./seed.js');
  await seedDemo(ctx, { email: process.env.SEED_OWNER_EMAIL, password: process.env.SEED_OWNER_PASSWORD });
  console.log(`Created Coillemore House with owner ${process.env.SEED_OWNER_EMAIL}`);
}
const app = await buildApp(ctx, { serveWeb: true });
await app.listen({ port: ctx.config.port, host: '0.0.0.0' });
console.log(`Concierge on ${ctx.config.publicUrl}`);
console.log(`  model: ${ctx.model.name}${ctx.model.name === 'demo' ? ' (no model key set: answers are shown verbatim from the approved guide)' : ''}`);
console.log(`  database: ${ctx.config.databaseUrl ? 'Postgres (DATABASE_URL)' : `embedded PGlite in ${ctx.config.pgliteDir ?? './data/pglite'}`}`);
console.log(`  whatsapp: ${ctx.whatsapp ? 'enabled' : 'not configured (owner inbox only)'}`);
console.log(`  weather: ${ctx.config.weather.provider}`);
