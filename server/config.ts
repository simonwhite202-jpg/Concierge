// Runtime configuration. Everything secret stays server-side.
export interface Config {
  port: number;
  publicUrl: string;
  databaseUrl: string | undefined; // postgres://… (Supabase, Neon, RDS…). Unset = embedded PGlite in ./data
  pgliteDir: string | undefined;   // 'memory://' for tests
  model: {
    provider: 'gemini' | 'anthropic' | 'demo';
    geminiApiKey?: string;
    geminiModel: string;
    geminiEmbeddingModel: string;
    anthropicApiKey?: string;
    anthropicModel: string;
  };
  weather: { provider: 'open-meteo' | 'demo' | 'off'; demoScenario: 'wet' | 'dry' };
  whatsapp: {
    token?: string;
    phoneNumberId?: string;
    appSecret?: string;
    verifyToken?: string;
    apiVersion: string;
    templateName: string;
    templateLang: string;
  };
  secureCookies: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const provider = (env.MODEL_PROVIDER ?? (env.GEMINI_API_KEY ? 'gemini' : env.ANTHROPIC_API_KEY ? 'anthropic' : 'demo')) as Config['model']['provider'];
  return {
    port: Number(env.PORT ?? 8787),
    publicUrl: (env.PUBLIC_URL ?? (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${env.PORT ?? 8787}`)).replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL || undefined,
    pgliteDir: env.PGLITE_DIR || undefined,
    model: {
      provider,
      geminiApiKey: env.GEMINI_API_KEY,
      geminiModel: env.GEMINI_MODEL ?? 'gemini-2.5-flash',
      geminiEmbeddingModel: env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001',
      anthropicApiKey: env.ANTHROPIC_API_KEY,
      anthropicModel: env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5',
    },
    weather: {
      provider: (env.WEATHER_PROVIDER ?? 'open-meteo') as Config['weather']['provider'],
      demoScenario: env.WEATHER_DEMO_SCENARIO === 'dry' ? 'dry' : 'wet',
    },
    whatsapp: {
      token: env.WHATSAPP_TOKEN,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      appSecret: env.WHATSAPP_APP_SECRET,
      verifyToken: env.WHATSAPP_VERIFY_TOKEN,
      apiVersion: env.WHATSAPP_API_VERSION ?? 'v23.0',
      templateName: env.WHATSAPP_TEMPLATE_NAME ?? 'guest_question',
      templateLang: env.WHATSAPP_TEMPLATE_LANG ?? 'en_GB',
    },
    secureCookies: env.NODE_ENV === 'production',
  };
}

export const whatsappEnabled = (c: Config) => Boolean(c.whatsapp.token && c.whatsapp.phoneNumberId);
