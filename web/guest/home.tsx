// Guest homepage: welcome, the concierge input, prompts, four shortcuts and today's suggestion.
// Presentation only; every action is a callback into GuestApp, which owns the data and the chat.
import {
  ArrowRight, BookOpen, CalendarDays, Coffee, Compass, CloudRain, Footprints, House, MapPin, Moon, Sparkles, Star, Sun, Utensils, type LucideIcon,
} from 'lucide-react';
import type { RankedIdea, Weather } from '../../shared/types';
import { ideaIcon, weatherIcon } from '../design/components';
import { lower, suggestion } from './screens';

export type PromptAction = { kind: 'house' } | { kind: 'ideas'; mood: 'everything' | 'food' | 'outdoors'; rain?: boolean } | { kind: 'host' } | { kind: 'plan' };
export interface HomePrompt { label: string; icon: LucideIcon; action: PromptAction }

/** A small fixed pool by time of day and weather. No model call is made to build these. */
export function contextualPrompts(hour: number, weather: Weather | null): HomePrompt[] {
  const house: HomePrompt = { label: 'How does the house work?', icon: House, action: { kind: 'house' } };
  const host: HomePrompt = { label: 'What does our host recommend?', icon: Star, action: { kind: 'host' } };
  let middle: HomePrompt;
  if (weather?.wet) middle = { label: 'What can we do in the rain?', icon: CloudRain, action: { kind: 'ideas', mood: 'everything', rain: true } };
  else if (hour < 11) middle = { label: 'Where should we go today?', icon: MapPin, action: { kind: 'ideas', mood: 'everything' } };
  else if (hour < 17) middle = { label: 'Where can we go for a walk?', icon: Footprints, action: { kind: 'ideas', mood: 'outdoors' } };
  else middle = { label: 'Where should we eat tonight?', icon: Utensils, action: { kind: 'ideas', mood: 'food' } };
  return [house, middle, host];
}

export function WelcomeHeading({ welcome, intro }: { welcome: string; intro: string }) {
  return (
    <div className="welcome-heading">
      <h1>{welcome}</h1>
      <p>{intro}</p>
    </div>
  );
}

export function ConciergeInput({ value, onChange, onSubmit, mic, inputRef }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void;
  mic: { supported: boolean; denied: boolean; listening: boolean; start: () => void; stop: () => void };
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <form className="concierge-input" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(); }}>
      <Sparkles className="ci-symbol" size={30} strokeWidth={1.6} aria-hidden />
      <label className="sr-only" htmlFor="home-ask">Ask the concierge</label>
      <input id="home-ask" ref={inputRef} type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={mic.listening ? 'Listening…' : 'Ask me anything…'} autoComplete="off" enterKeyHint="send" />
      <span className="ci-divider" aria-hidden />
      {mic.supported && !mic.denied && (
        <button type="button" className={`ci-mic ${mic.listening ? 'live' : ''}`} onClick={mic.listening ? mic.stop : mic.start} aria-pressed={mic.listening} aria-label={mic.listening ? 'Stop recording' : 'Speak your question'}>
          <MicGlyph />
        </button>
      )}
      <button className="ci-send" disabled={!value.trim()} aria-label="Ask">
        <ArrowRight size={28} strokeWidth={2} aria-hidden />
      </button>
    </form>
  );
}

function MicGlyph() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4" />
    </svg>
  );
}

export function SuggestedPrompts({ prompts, onPick }: { prompts: HomePrompt[]; onPick: (p: HomePrompt) => void }) {
  return (
    <div className="prompt-chips" aria-label="Conversation starters">
      {prompts.map((p) => (
        <button key={p.label} className="prompt-chip" onClick={() => onPick(p)}>
          <p.icon size={22} strokeWidth={1.75} aria-hidden />
          {p.label}
        </button>
      ))}
    </div>
  );
}

export type CardKey = 'guide' | 'explore' | 'food' | 'plan';
const CARDS: [CardKey, LucideIcon, string, string][] = [
  ['guide', BookOpen, 'House guide', 'Everything you need to know about the house.'],
  ['explore', Compass, 'Explore nearby', 'Walks, beaches, places to visit and things to do.'],
  ['food', Utensils, 'Eat & drink', 'Local cafés, restaurants and food recommendations.'],
  ['plan', CalendarDays, 'Plan my day', 'Ideas for today, based on the weather.'],
];

export function QuickAccessGrid({ onOpen }: { onOpen: (k: CardKey) => void }) {
  return (
    <nav className="quick-grid" aria-label="Shortcuts">
      {CARDS.map(([k, Icon, title, desc]) => (
        <button key={k} className="quick-card" onClick={() => onOpen(k)}>
          <Icon className="qc-icon" size={48} strokeWidth={1.75} aria-hidden />
          <span className="qc-title">{title}</span>
          <span className="qc-row">
            <span className="qc-desc">{desc}</span>
            <ArrowRight size={24} strokeWidth={1.75} aria-hidden />
          </span>
        </button>
      ))}
    </nav>
  );
}

/**
 * Today's suggestion from the host's own recommendations and the property's forecast.
 * Deterministic, so nothing is generated per page load. Falls back to a generic prompt
 * when there is nothing reliable to suggest.
 */
export function dailySuggestion(weather: Weather | null, ideas: RankedIdea[], hour: number) {
  const s = suggestion(weather, ideas);
  if (!s || !weather || weather.status === 'unavailable') {
    return { icon: hour >= 18 ? Moon : Compass, headline: 'Let’s find something good to do today.', body: null as string | null, idea: s?.idea ?? null, pair: null as RankedIdea | null };
  }
  const lead = weather.headline ?? (weather.wet ? 'A wet day' : 'A dry day');
  const plan = s.pair ? `${lower(s.pair.title)}, then ${lower(s.idea.title)} later` : lower(s.idea.title);
  const icon = s.pair || weather.wet ? weatherIcon(weather) : s.idea.moods.includes('food') ? (hour < 11 ? Coffee : Utensils) : weather.wet === false ? Sun : ideaIcon(s.idea);
  return { icon, headline: `${lead}. Best plan: ${plan}.`, body: null, idea: s.idea, pair: s.pair };
}

export function DailySuggestion({ weather, ideas, hour, onExplore }: { weather: Weather | null; ideas: RankedIdea[]; hour: number; onExplore: (d: ReturnType<typeof dailySuggestion>) => void }) {
  const d = dailySuggestion(weather, ideas, hour);
  return (
    <section className="daily" aria-labelledby="daily-h">
      <d.icon className="daily-icon" size={64} strokeWidth={1.5} aria-hidden />
      <span className="daily-divider" aria-hidden />
      <div className="daily-body">
        <span className="daily-label" id="daily-h">Today’s suggestion</span>
        <p className="daily-text">{d.headline}</p>
        {d.body && <p className="daily-sub">{d.body}</p>}
      </div>
      <button className="daily-btn" onClick={() => onExplore(d)}>
        {d.idea ? 'Explore this idea' : 'Plan my day'} <ArrowRight size={22} strokeWidth={2} aria-hidden />
      </button>
    </section>
  );
}
