import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import type { ModelAdapter } from './model.js';
import type { WhatsAppClient } from './whatsapp-client.js';
import type { WeatherAdapter } from './weather.js';

export interface Ctx {
  db: Db;
  config: Config;
  model: ModelAdapter;
  whatsapp: WhatsAppClient | null;
  weather: WeatherAdapter;
  now: () => Date;
  log: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);
