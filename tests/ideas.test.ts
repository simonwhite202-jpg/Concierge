import { afterEach, describe, expect, it } from 'vitest';
import { rankIdeas, type RecRow } from '../server/services/ideas.js';
import { createWeather, demoWeather } from '../server/services/weather.js';
import { setup } from './helpers.js';

const row = (o: Partial<RecRow>): RecRow => ({
  id: o.title ?? 'x', title: 'x', place: '', description: '', photo_url: null, moods: [], pace: ['easy'], weather: 'any', transport: ['car'],
  access_note: '', latitude: null, longitude: null, coords_verified: false, official_url: null, sort_order: 0, active: true, is_demo: false, ...o,
});

describe('ranking local ideas', () => {
  const rows = [
    row({ title: 'Harbour walk', weather: 'dry', transport: ['car', 'on_foot'], moods: ['outdoors'] }),
    row({ title: 'Lunch', weather: 'sheltered', moods: ['food'] }),
    row({ title: 'Castle', weather: 'any', pace: ['easy', 'full_day'], moods: ['stories'] }),
    row({ title: 'Village museum', weather: 'sheltered', transport: ['on_foot', 'car'], moods: ['stories'] }),
    row({ title: 'Long hike', weather: 'dry', pace: ['full_day'], transport: ['on_foot'] }),
  ];

  it('on foot + easy + rain: only host-confirmed walks, weather explained', () => {
    const r = rankIdeas(rows, { mood: 'everything', transport: 'on_foot', pace: 'easy' }, demoWeather('wet'));
    expect(r.ideas.map((i) => i.title)).toEqual(['Village museum']);
    expect(r.ideas[0].why).toMatch(/rain/);
    expect(r.ideas[0].why).toMatch(/walk there from the house/);
  });

  it('shows a useful empty state when nothing fits', () => {
    const r = rankIdeas([rows[0], rows[1]], { mood: 'everything', transport: 'on_foot', pace: 'easy' }, demoWeather('wet'));
    expect(r.ideas).toEqual([]);
    expect(r.emptyMessage).toMatch(/Car/);
  });

  it('rainy easy day with a car favours sheltered ideas', () => {
    const r = rankIdeas(rows, { mood: 'everything', transport: 'car', pace: 'easy' }, demoWeather('wet'));
    expect(r.ideas.length).toBeLessThanOrEqual(3);
    expect(['Lunch', 'Village museum']).toContain(r.ideas[0].title);
    expect(r.ideas.every((i) => i.weather !== 'dry')).toBe(true);
  });

  it('changing the mood changes the top idea', () => {
    const food = rankIdeas(rows, { mood: 'food', transport: 'car', pace: 'easy' }, demoWeather('dry'));
    const stories = rankIdeas(rows, { mood: 'stories', transport: 'car', pace: 'easy' }, demoWeather('dry'));
    expect(food.ideas[0].title).toBe('Lunch');
    expect(['Castle', 'Village museum']).toContain(stories.ideas[0].title);
  });

  it('unknown forecast → all-weather ideas only, labelled unavailable', async () => {
    const failing = createWeather('open-meteo', 'wet', (async () => { throw new Error('offline'); }) as any);
    const w = await failing.forecast({ latitude: 57, longitude: -5, timezone: 'Europe/London' });
    expect(w.status).toBe('unavailable');
    expect(w.summary).toBe('Forecast unavailable');
    const r = rankIdeas(rows, { mood: 'everything', transport: 'car', pace: 'easy' }, w);
    expect(r.ideas.every((i) => i.weather !== 'dry')).toBe(true);
  });

  it('parses a live Open-Meteo response', async () => {
    const fake = (async () => new Response(JSON.stringify({ daily: { weather_code: [63], precipitation_probability_max: [90], precipitation_sum: [8], temperature_2m_max: [8.6] } }))) as any;
    const w = await createWeather('open-meteo', 'wet', fake).forecast({ latitude: 57, longitude: -5, timezone: 'Europe/London' });
    expect(w).toMatchObject({ status: 'ok', wet: true, source: 'Open-Meteo' });
    expect(w.summary).toContain('Rain');
  });
});

describe('ideas API', () => {
  let h: Awaited<ReturnType<typeof setup>>;
  afterEach(() => h?.close());

  it('demo cards: on foot gives the empty state; car + rain avoids the dry-only walk', async () => {
    h = await setup({ weather: 'wet' });
    const phone = await h.phoneGuest(await h.stayToken());
    const foot = (await phone('GET', '/api/guest/ideas?transport=on_foot&pace=easy&mood=everything')).json;
    expect(foot.ideas).toEqual([]);
    expect(foot.emptyMessage).toBeTruthy();
    const car = (await phone('GET', '/api/guest/ideas?transport=car&pace=easy&mood=everything')).json;
    expect(car.weather.status).toBe('demo');
    expect(car.ideas.map((i: any) => i.title)).not.toContain('A Plockton waterfront wander');
    expect(car.ideas[0].directionsUrl).toBeNull(); // coordinates not verified yet
    await phone('POST', '/api/guest/saved', { ideaId: car.ideas[0].id, saved: true });
    expect((await phone('GET', '/api/guest/saved')).json.ideas).toHaveLength(1);
  });
});
