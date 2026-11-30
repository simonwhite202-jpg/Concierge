// Weather adapter. Open-Meteo needs no API key (check its terms for commercial use; a paid
// plan or another provider can be dropped in behind the same interface).
import type { DayPart, Weather } from '../../shared/types.js';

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

const WET_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99];

export const demoWeather = (scenario: 'wet' | 'dry', now = new Date()): Weather =>
  scenario === 'wet'
    ? {
        status: 'demo', wet: true, summary: 'Sample weather (demo): rain this morning, clearing later, 9°C', condition: 'Rain', headline: 'Rain clearing by 2pm',
        tempMaxC: 9, precipitationChance: 85, fetchedAt: now.toISOString(), source: 'Demo data',
        parts: [
          { label: 'Morning', wet: true, condition: 'Rain', tempC: 7 },
          { label: 'Midday', wet: true, condition: 'Showers', tempC: 8 },
          { label: 'Afternoon', wet: false, condition: 'Clearing', tempC: 9 },
          { label: 'Evening', wet: false, condition: 'Cloudy', tempC: 7 },
        ],
      }
    : {
        status: 'demo', wet: false, summary: 'Sample weather (demo): dry with sunny spells, 14°C', condition: 'Sunny spells', headline: 'Dry all day',
        tempMaxC: 14, precipitationChance: 10, fetchedAt: now.toISOString(), source: 'Demo data',
        parts: [
          { label: 'Morning', wet: false, condition: 'Bright', tempC: 10 },
          { label: 'Midday', wet: false, condition: 'Sunny spells', tempC: 13 },
          { label: 'Afternoon', wet: false, condition: 'Sunny spells', tempC: 14 },
          { label: 'Evening', wet: false, condition: 'Clear', tempC: 11 },
        ],
      };

const PART_HOURS: [DayPart['label'], number[]][] = [['Morning', [8, 9, 10, 11]], ['Midday', [12, 13]], ['Afternoon', [14, 15, 16, 17]], ['Evening', [18, 19, 20, 21]]];
const hourLabel = (h: number) => (h === 12 ? '12pm' : h > 12 ? `${h - 12}pm` : `${h}am`);

/** Morning/midday/afternoon/evening from hourly data, plus a one-line headline. */
export function dayParts(hourly: { time: string[]; weather_code: number[]; precipitation_probability: number[]; temperature_2m: number[] }) {
  const byHour = new Map<number, { code: number; chance: number; temp: number }>();
  hourly.time.forEach((t, i) => byHour.set(Number(t.slice(11, 13)), { code: hourly.weather_code[i], chance: hourly.precipitation_probability[i], temp: hourly.temperature_2m[i] }));
  const isWet = (x?: { code: number; chance: number }) => Boolean(x && (x.chance >= 50 || WET_CODES.includes(x.code)));
  const parts: DayPart[] = PART_HOURS.map(([label, hours]) => {
    const xs = hours.map((h) => byHour.get(h)).filter(Boolean) as { code: number; chance: number; temp: number }[];
    const wetCount = xs.filter(isWet).length;
    const mid = xs[Math.floor(xs.length / 2)];
    return { label, wet: wetCount * 2 >= xs.length && xs.length > 0, condition: mid ? CODES[mid.code] ?? 'Mixed' : 'No data', tempC: mid ? Math.round(mid.temp) : null };
  });
  let headline: string;
  const wetHours = [...byHour.entries()].filter(([h, x]) => h >= 8 && h <= 21 && isWet(x)).map(([h]) => h);
  if (!wetHours.length) headline = 'Dry all day';
  else if (wetHours.length >= 10) headline = 'Wet most of the day';
  else if (wetHours[0] <= 9 && Math.max(...wetHours) < 17) headline = `Rain clearing by ${hourLabel(Math.max(...wetHours) + 1)}`;
  else headline = `Rain likely from ${hourLabel(wetHours[0])}`;
  return { parts, headline };
}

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
          hourly: 'weather_code,precipitation_probability,temperature_2m',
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
        const hourly = d.hourly?.time?.length ? dayParts(d.hourly) : null;
        const w: Weather = {
          status: 'ok',
          wet,
          summary: `${CODES[code] ?? 'Mixed'}${chance != null ? `, ${chance}% chance of rain` : ''}${temp != null ? `, up to ${Math.round(temp)}°C` : ''}`,
          condition: CODES[code] ?? 'Mixed',
          headline: hourly?.headline,
          parts: hourly?.parts,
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
