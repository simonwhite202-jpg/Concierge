import { existsSync } from 'node:fs';
import { loadConfig, whatsappEnabled, type Config } from './config.js';
import { migrate, openDb } from './db/index.js';
import type { Ctx } from './services/context.js';
import { createModel } from './services/model.js';
import { createWeather } from './services/weather.js';
import { createWhatsAppClient } from './services/whatsapp-client.js';

export async function createContext(config?: Config): Promise<Ctx> {
  if (!config) {
    if (existsSync('.env')) process.loadEnvFile('.env');
    config = loadConfig();
  }
  const db = await openDb({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
  await migrate(db);
  return {
    db,
    config,
    model: createModel(config.model),
    whatsapp: whatsappEnabled(config) ? createWhatsAppClient(config.whatsapp) : null,
    weather: createWeather(config.weather.provider, config.weather.demoScenario),
    now: () => new Date(),
    log: {
      info: (...a) => console.log('[info]', ...a.map(fmt)),
      warn: (...a) => console.warn('[warn]', ...a.map(fmt)),
      error: (...a) => console.error('[error]', ...a.map(fmt)),
    },
  };
}

const fmt = (x: unknown) => (typeof x === 'object' ? JSON.stringify(x) : x);
