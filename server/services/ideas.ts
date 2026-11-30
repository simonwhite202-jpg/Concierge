// Ranking the host's curated local ideas for today's choices and forecast.
import type { Idea, IdeasResponse, Mood, Pace, RankedIdea, Transport, Weather } from '../../shared/types.js';

export interface RecRow {
  id: string;
  title: string;
  place: string;
  description: string;
  photo_url: string | null;
  moods: Mood[];
  pace: Pace[];
  weather: 'any' | 'dry' | 'sheltered';
  transport: Transport[];
  access_note: string;
  latitude: number | null;
  longitude: number | null;
  coords_verified: boolean;
  official_url: string | null;
  sort_order: number;
  active: boolean;
  is_demo: boolean;
}

export function toIdea(r: RecRow, saved = false): Idea {
  return {
    id: r.id,
    title: r.title,
    place: r.place,
    description: r.description,
    photoUrl: r.photo_url,
    moods: r.moods,
    pace: r.pace,
    weather: r.weather,
    transport: r.transport,
    accessNote: r.access_note,
    // Directions only when the host has verified the coordinates.
    directionsUrl: r.coords_verified && r.latitude != null && r.longitude != null ? `https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}` : null,
    officialUrl: r.official_url,
    isDemo: r.is_demo,
    saved,
  };
}

export interface Prefs {
  mood: Mood;
  transport: Transport;
  pace: Pace;
}

const MOOD_WORDS: Record<Mood, string> = { everything: '', food: 'food and slow moments', outdoors: 'fresh air and scenery', stories: 'places and stories' };

export function rankIdeas(rows: RecRow[], prefs: Prefs, weather: Weather, savedIds = new Set<string>(), limit = 3, browse = false): IdeasResponse {
  const wet = weather.wet; // null = unknown
  const scored: { r: RecRow; score: number; why: string }[] = [];
  for (const r of rows) {
    if (!r.active) continue;
    // Hard constraints
    if (prefs.transport === 'on_foot' && !r.transport.includes('on_foot')) continue; // host-confirmed walk only
    if (!browse && prefs.pace === 'easy' && !r.pace.includes('easy')) continue;
    // Browsing (Explore) lists everything; weather only reorders it there.
    if (!browse && wet === true && r.weather === 'dry') continue;
    if (!browse && wet === null && r.weather === 'dry') continue; // forecast unknown → all-weather ideas only

    let score = 10 - r.sort_order * 0.01;
    const reasons: string[] = [];
    const moodMatch = prefs.mood === 'everything' || r.moods.includes(prefs.mood);
    if (prefs.mood !== 'everything') score += moodMatch ? 6 : -6;
    if (prefs.pace === 'full_day' && r.pace.includes('full_day')) score += 2;
    if (wet === true) score += r.weather === 'sheltered' ? 4 : 0;
    if (wet === false) score += r.weather === 'dry' ? 3 : r.weather === 'any' ? 1 : 0;

    if (wet === true) reasons.push(r.weather === 'sheltered' ? 'it keeps you out of the rain' : 'it works in wet weather with a good jacket');
    else if (wet === false) reasons.push(r.weather === 'dry' ? 'it is at its best on a dry day like today' : 'it suits today’s drier weather');
    else reasons.push('it works whatever the weather does');
    if (prefs.mood !== 'everything' && moodMatch) reasons.unshift(`it fits a ${MOOD_WORDS[prefs.mood]} mood`);
    if (prefs.transport === 'on_foot') reasons.push('your host has confirmed you can walk there from the house');
    else if (prefs.pace === 'easy' && r.pace.includes('easy')) reasons.push('it is an easy outing');
    else if (prefs.pace === 'full_day' && r.pace.includes('full_day')) reasons.push('there is enough to fill the day');

    scored.push({ r, score, why: sentence(reasons) });
  }
  scored.sort((a, b) => b.score - a.score);
  const ideas: RankedIdea[] = scored.slice(0, limit).map(({ r, why }) => ({ ...toIdea(r, savedIds.has(r.id)), why }));
  let emptyMessage: string | undefined;
  if (!ideas.length) {
    emptyMessage =
      prefs.transport === 'on_foot'
        ? 'Your host hasn’t confirmed any of their ideas as walkable from the house yet. Try “Car”, or ask your host for a walk nearby.'
        : prefs.pace === 'easy'
          ? 'None of your host’s ideas fit an easy day in today’s weather. Try “Make a day of it”.'
          : 'None of your host’s ideas fit those choices today. Try changing one of them.';
  }
  return { weather, ideas, emptyMessage };
}

function sentence(parts: string[]): string {
  const p = parts.slice(0, 3);
  const body = p.length > 1 ? `${p.slice(0, -1).join(', ')} and ${p[p.length - 1]}` : p[0];
  return `Suggested because ${body}.`;
}
