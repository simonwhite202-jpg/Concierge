// Usage: npm run create-owner -- email@example.com "Full Name" password [property-slug]
import { createContext } from '../server/bootstrap.js';
import { hashPassword } from '../server/services/security.js';

const [email, name, password, slug] = process.argv.slice(2);
if (!email || !name || !password) {
  console.error('Usage: npm run create-owner -- email "Name" password [property-slug]');
  process.exit(1);
}
const ctx = await createContext();
const o = await ctx.db.one<{ id: string }>(
  `insert into owners (email, name, password_hash) values ($1,$2,$3)
   on conflict (email) do update set name = excluded.name, password_hash = excluded.password_hash returning id`,
  [email, name, await hashPassword(password)],
);
if (slug) {
  const p = await ctx.db.one<{ id: string }>('select id from properties where slug = $1', [slug]);
  if (!p) console.error(`No property with slug ${slug}`);
  else await ctx.db.query('insert into property_members (property_id, owner_id) values ($1,$2) on conflict do nothing', [p.id, o!.id]);
}
console.log(`Owner ${email} ready.`);
await ctx.db.close();
