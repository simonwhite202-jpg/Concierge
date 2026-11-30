// Weather adapter. Open-Meteo needs no API key (check its terms for commercial use; a paid
// plan or another provider can be dropped in behind the same interface).
import type { Weather } from '../../shared/types.js';

export interface WeatherAdapter {
  forecast(p: { latitude: number | null; longitude: number | null; timezone: string }, scenario?: 'wet' | 'dry'): Promise<Weather>;
}

// WMO weather codes → words
const CODES: Record<number, string> = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers',
  95: 'Thunderstorms', 96: 'Thunderstorms', 99: 'Thunderstorms',
};

export const demoWeather = (scenario: 'wet' | 'dry', now = new Date()): Weather =>
  scenario === 'wet'
    ? { status: 'demo', wet: true, summary: 'Sample weather (demo): rain most of the day, 9°C', tempMaxC: 9, precipitationChance: 85, fetchedAt: now.toISOString(), source: 'Demo data' }
    : { status: 'demo', wet: false, summary: 'Sample weather (demo): dry with sunny spells, 14°C', tempMaxC: 14, precipitationChance: 10, fetchedAt: now.toISOString(), source: 'Demo data' };

const unavailable = (now = new Date()): Weather => ({ status: 'unavailable', wet: null, summary: 'Forecast unavailable', fetchedAt: now.toISOString(), source: 'Open-Meteo' });

export function createWeather(provider: 'open-meteo' | 'demo' | 'off', defaultScenario: 'wet' | 'dry', fetchImpl: typeof fetch = fetch): WeatherAdapter {
  const cache = new Map<string, { at: number; w: Weather }>();
  return {
    async forecast(p, scenario) {
      if (scenario) return demoWeather(scenario);
      if (provider === 'demo') return demoWeather(defaultScenario);
      if (provider === 'off' || p.latitude == null || p.longitude == null) return unavailable();
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: p.timezone }).format(new Date()); // YYYY-MM-DD local
      const key = `${p.latitude},${p.longitude},${day}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < 30 * 60_000) return hit.w;
      try {
        const u = new URL('https://api.open-meteo.com/v1/forecast');
        u.search = new URLSearchParams({
          latitude: String(p.latitude),
          longitude: String(p.longitude),
          daily: 'weather_code,precipitation_probability_max,precipitation_sum,temperature_2m_max,wind_speed_10m_max',
          timezone: p.timezone,
          start_date: day,
          end_date: day,
        }).toString();
        const res = await fetchImpl(u, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) throw new Error(`open-meteo ${res.status}`);
        const d: any = await res.json();
        const code = d.daily?.weather_code?.[0];
        const chance = d.daily?.precipitation_probability_max?.[0];
        const mm = d.daily?.precipitation_sum?.[0];
        const temp = d.daily?.temperature_2m_max?.[0];
        if (code == null && chance == null) throw new Error('empty forecast');
        const wet = (chance ?? 0) >= 50 || (mm ?? 0) >= 2 || [61, 63, 65, 80, 81, 82, 95, 96, 99].includes(code);
        const w: Weather = {
          status: 'ok',
          wet,
          summary: `${CODES[code] ?? 'Mixed'}${chance != null ? `, ${chance}% chance of rain` : ''}${temp != null ? `, up to ${Math.round(temp)}°C` : ''}`,
          tempMaxC: temp,
          precipitationChance: chance,
          fetchedAt: new Date().toISOString(),
          source: 'Open-Meteo',
        };
        cache.set(key, { at: Date.now(), w });
        return w;
      } catch {
        return unavailable();
      }
    },
  };
}
