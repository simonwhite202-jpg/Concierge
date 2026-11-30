import { createContext } from '../server/bootstrap.js';

const ctx = await createContext(); // runs migrations
console.log('Migrations applied.');
await ctx.db.close();
