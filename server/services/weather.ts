// Weather adapter. Open-Meteo needs no API key (check its terms for commercial use; a paid
// plan or another provider can be dropped in behind the same interface).
// Always uses the property's coordinates, never the guest's location.
import type { DayPart, Weather, WeatherDetail } from '../../shared/types.js';

type Place = { latitude: number | null; longitude: number | null; timezone: string };

export interface WeatherAdapter {
  forecast(p: Place, scenario?: 'wet' | 'dry'): Promise<Weather>;
  detail(p: Place): Promise<WeatherDetail>;
}

// WMO weather codes → words
const CODES: Record<number, string> = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers',
  95: 'Thunderstorms', 96: 'Thunderstorms', 99: 'Thunderstorms',
};
const WET_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99];
const words = (code: number | undefined) => (code == null ? 'Mixed' : CODES[code] ?? 'Mixed');

const demoParts = (wet: boolean): DayPart[] =>
  wet
    ? [
        { label: 'Morning', wet: true, condition: 'Rain', tempC: 7 },
        { label: 'Midday', wet: true, condition: 'Showers', tempC: 8 },
        { label: 'Afternoon', wet: false, condition: 'Clearing', tempC: 9 },
        { label: 'Evening', wet: false, condition: 'Cloudy', tempC: 7 },
      ]
    : [
        { label: 'Morning', wet: false, condition: 'Bright', tempC: 10 },
        { label: 'Midday', wet: false, condition: 'Sunny spells', tempC: 13 },
        { label: 'Afternoon', wet: false, condition: 'Sunny spells', tempC: 14 },
        { label: 'Evening', wet: false, condition: 'Clear', tempC: 11 },
      ];

/** Fixed sample weather for development and tests. Marked status 'demo' so the UI can say so. */
export const demoWeather = (scenario: 'wet' | 'dry', now = new Date()): Weather =>
  scenario === 'wet'
    ? {
        status: 'demo', wet: true, summary: 'Sample weather (demo): rain this morning, clearing later, 9°C', condition: 'Rain', headline: 'Rain clearing by 2pm',
        tempMaxC: 9, tempNowC: 8, precipitationChance: 85, fetchedAt: now.toISOString(), source: 'Demo data', parts: demoParts(true),
      }
    : {
        status: 'demo', wet: false, summary: 'Sample weather (demo): dry with sunny spells, 14°C', condition: 'Sunny spells', headline: 'Dry all day',
        tempMaxC: 14, tempNowC: 12, precipitationChance: 10, fetchedAt: now.toISOString(), source: 'Demo data', parts: demoParts(false),
      };

const PART_HOURS: [DayPart['label'], number[]][] = [['Morning', [8, 9, 10, 11]], ['Midday', [12, 13]], ['Afternoon', [14, 15, 16, 17]], ['Evening', [18, 19, 20, 21]]];
const hourLabel = (h: number) => (h === 12 ? '12pm' : h === 0 ? 'midnight' : h > 12 ? `${h - 12}pm` : `${h}am`);

type Hourly = { time: string[]; weather_code: number[]; precipitation_probability: number[]; temperature_2m: number[]; wind_speed_10m?: number[] };

/**
 * Morning/midday/afternoon/evening from today's hourly data, plus a headline about the rest of
 * the day (from `fromHour`, the property's current local hour).
 */
export function dayParts(hourly: Hourly, fromHour = 0, day?: string) {
  const byHour = new Map<number, { code: number; chance: number; temp: number }>();
  hourly.time.forEach((t, i) => {
    if (day && !t.startsWith(day)) return;
    byHour.set(Number(t.slice(11, 13)), { code: hourly.weather_code[i], chance: hourly.precipitation_probability[i], temp: hourly.temperature_2m[i] });
  });
  const isWet = (x?: { code: number; chance: number }) => Boolean(x && (x.chance >= 50 || WET_CODES.includes(x.code)));
  const parts: DayPart[] = PART_HOURS.map(([label, hours]) => {
    const xs = hours.map((h) => byHour.get(h)).filter(Boolean) as { code: number; chance: number; temp: number }[];
    const wetCount = xs.filter(isWet).length;
    const mid = xs[Math.floor(xs.length / 2)];
    return { label, wet: wetCount * 2 >= xs.length && xs.length > 0, condition: mid ? words(mid.code) : 'No data', tempC: mid ? Math.round(mid.temp) : null };
  });
  const start = Math.max(8, fromHour);
  const remaining = [...byHour.entries()].filter(([h]) => h >= start && h <= 21);
  const wetHours = remaining.filter(([, x]) => isWet(x)).map(([h]) => h);
  let headline: string;
  if (!remaining.length) {
    const late = [...byHour.entries()].filter(([h]) => h >= fromHour);
    headline = late.some(([, x]) => isWet(x)) ? 'Rain tonight' : 'Dry tonight';
  } else if (!wetHours.length) headline = fromHour >= 15 ? 'Dry for the rest of the day' : 'Dry all day';
  else if (wetHours.length >= Math.max(3, remaining.length * 0.7)) headline = fromHour >= 15 ? 'Wet for the rest of the day' : 'Wet most of the day';
  else if (wetHours[0] <= start + 1 && Math.max(...wetHours) < 20) headline = `Rain clearing by ${hourLabel(Math.max(...wetHours) + 1)}`;
  else headline = `Rain likely from ${hourLabel(wetHours[0])}`;
  return { parts, headline };
}

const unavailable = (now = new Date()): Weather => ({ status: 'unavailable', wet: null, summary: 'Forecast unavailable', fetchedAt: now.toISOString(), source: 'Open-Meteo' });
const unavailableDetail = (now = new Date()): WeatherDetail => ({ status: 'unavailable', source: 'Open-Meteo', fetchedAt: now.toISOString(), hours: [], days: [] });

const localNow = (tz: string) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const get = (t: string) => f.find((x) => x.type === t)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
};

export function createWeather(provider: 'open-meteo' | 'demo' | 'off', defaultScenario: 'wet' | 'dry', fetchImpl: typeof fetch = fetch): WeatherAdapter {
  // One request per property every 30 minutes covers both the summary and the detail view.
  const cache = new Map<string, { at: number; d: any }>();
  const load = async (p: Place) => {
    const { day } = localNow(p.timezone);
    const key = `${p.latitude},${p.longitude},${day}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.d;
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: String(p.latitude),
      longitude: String(p.longitude),
      current: 'temperature_2m,weather_code,wind_speed_10m',
      hourly: 'weather_code,precipitation_probability,temperature_2m,wind_speed_10m',
      daily: 'weather_code,precipitation_probability_max,precipitation_sum,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,sunrise,sunset',
      wind_speed_unit: 'mph',
      timezone: p.timezone,
      forecast_days: '4',
    }).toString();
    const res = await fetchImpl(u, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    const d: any = await res.json();
    if (d.daily?.weather_code?.[0] == null && d.daily?.precipitation_probability_max?.[0] == null) throw new Error('empty forecast');
    cache.set(key, { at: Date.now(), d });
    return d;
  };

  return {
    async forecast(p, scenario) {
      if (scenario) return demoWeather(scenario);
      if (provider === 'demo') return demoWeather(defaultScenario);
      if (provider === 'off' || p.latitude == null || p.longitude == null) return unavailable();
      try {
        const d = await load(p);
        const { day, hour } = localNow(p.timezone);
        const code = d.daily?.weather_code?.[0];
        const chance = d.daily?.precipitation_probability_max?.[0];
        const mm = d.daily?.precipitation_sum?.[0];
        const temp = d.daily?.temperature_2m_max?.[0];
        const hourly = d.hourly?.time?.length ? dayParts(d.hourly, hour, day) : null;
        // "Wet" is about the rest of today when hourly data allows, otherwise the whole day.
        const wet = hourly ? !/^Dry/.test(hourly.headline) : (chance ?? 0) >= 50 || (mm ?? 0) >= 2 || WET_CODES.includes(code);
        return {
          status: 'ok',
          wet,
          summary: `${words(code)}${chance != null ? `, ${chance}% chance of rain` : ''}${temp != null ? `, up to ${Math.round(temp)}°C` : ''}`,
          condition: words(d.current?.weather_code ?? code),
          headline: hourly?.headline,
          parts: hourly?.parts,
          tempMaxC: temp,
          tempNowC: d.current?.temperature_2m != null ? Math.round(d.current.temperature_2m) : undefined,
          precipitationChance: chance,
          fetchedAt: new Date().toISOString(),
          source: 'Open-Meteo',
        };
      } catch {
        return unavailable();
      }
    },

    async detail(p) {
      if (provider === 'demo') return demoDetail(defaultScenario);
      if (provider === 'off' || p.latitude == null || p.longitude == null) return unavailableDetail();
      try {
        const d = await load(p);
        const { day, hour } = localNow(p.timezone);
        const h = d.hourly ?? {};
        const hours = (h.time ?? [])
          .map((t: string, i: number) => ({
            time: t,
            tempC: Math.round(h.temperature_2m[i]),
            rainChance: h.precipitation_probability?.[i] ?? null,
            windMph: h.wind_speed_10m?.[i] != null ? Math.round(h.wind_speed_10m[i]) : null,
            condition: words(h.weather_code?.[i]),
            wet: (h.precipitation_probability?.[i] ?? 0) >= 50 || WET_CODES.includes(h.weather_code?.[i]),
          }))
          .filter((x: { time: string }) => x.time > `${day}T${String(hour).padStart(2, '0')}` || x.time.startsWith(`${day}T${String(hour).padStart(2, '0')}`))
          .slice(0, 12);
        const dl = d.daily ?? {};
        const days = (dl.time ?? []).map((t: string, i: number) => ({
          date: t,
          condition: words(dl.weather_code?.[i]),
          maxC: dl.temperature_2m_max?.[i] != null ? Math.round(dl.temperature_2m_max[i]) : null,
          minC: dl.temperature_2m_min?.[i] != null ? Math.round(dl.temperature_2m_min[i]) : null,
          rainChance: dl.precipitation_probability_max?.[i] ?? null,
          windMph: dl.wind_speed_10m_max?.[i] != null ? Math.round(dl.wind_speed_10m_max[i]) : null,
          sunrise: dl.sunrise?.[i]?.slice(11, 16) ?? null,
          sunset: dl.sunset?.[i]?.slice(11, 16) ?? null,
          wet: (dl.precipitation_probability_max?.[i] ?? 0) >= 50 || WET_CODES.includes(dl.weather_code?.[i]),
        }));
        return {
          status: 'ok', source: 'Open-Meteo', fetchedAt: new Date().toISOString(), hours, days,
          now: d.current ? { tempC: Math.round(d.current.temperature_2m), condition: words(d.current.weather_code), windMph: d.current.wind_speed_10m != null ? Math.round(d.current.wind_speed_10m) : null } : undefined,
        };
      } catch {
        return unavailableDetail();
      }
    },
  };
}

function demoDetail(scenario: 'wet' | 'dry', now = new Date()): WeatherDetail {
  const wet = scenario === 'wet';
  const base = new Date(now);
  base.setMinutes(0, 0, 0);
  const hours = Array.from({ length: 12 }, (_, i) => {
    const t = new Date(base.getTime() + i * 3600_000);
    const rain = wet && i < 4;
    return { time: t.toISOString().slice(0, 16), tempC: (wet ? 8 : 12) + (i < 6 ? Math.floor(i / 2) : 3 - Math.floor((i - 6) / 2)), rainChance: rain ? 80 : 15, windMph: wet ? 14 : 8, condition: rain ? 'Rain' : wet ? 'Cloudy' : 'Sunny spells', wet: rain };
  });
  const days = Array.from({ length: 4 }, (_, i) => {
    const d = new Date(now.getTime() + i * 86400_000).toISOString().slice(0, 10);
    const w = wet ? i % 2 === 0 : i === 2;
    return { date: d, condition: w ? 'Showers' : 'Sunny spells', maxC: w ? 9 : 13, minC: w ? 4 : 6, rainChance: w ? 75 : 15, windMph: w ? 18 : 9, sunrise: '08:31', sunset: '15:47', wet: w };
  });
  return { status: 'demo', source: 'Demo data', fetchedAt: now.toISOString(), hours, days, now: { tempC: wet ? 8 : 12, condition: wet ? 'Rain' : 'Sunny spells', windMph: wet ? 14 : 8 } };
}
