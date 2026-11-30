import { createContext } from '../server/bootstrap.js';
import { seedDemo } from '../server/seed.js';

const email = process.env.SEED_OWNER_EMAIL ?? 'host@example.com';
const password = process.env.SEED_OWNER_PASSWORD ?? 'coillemore-demo';
const ctx = await createContext();
const r = await seedDemo(ctx, { email, password });
console.log(r.created ? `Seeded Coillemore House. Owner sign-in: ${email} / ${password}` : 'Coillemore House already exists; nothing to do.');
await ctx.db.close();
