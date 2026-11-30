// Guest screens 5–12: house guide, explore, place details, host's favourites, plan my day,
// take it with you, idle and voice. Presentation and light state only; data arrives via props.
import {
  Bath, Bed, Bookmark, BookmarkCheck, BookOpen, Car, CircleHelp, Clock, CloudRain, Compass, ExternalLink, Flame, Footprints, House, Info, Key, Landmark,
  LogOut, MapPin, X, Cloud, Droplets, Wind, Sunrise, Sunset, MessageCircle, Mic, Music, Navigation, ParkingSquare, Phone, Search, Shirt, Square, Star, Sun, Trash2, Tv, Utensils, Volume2,
  WashingMachine, Wifi, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { extractSteps, lexicalSearch } from '../../shared/text';
import type { DayPart, WeatherDetail, GuestProperty, GuideEntryPublic, Idea, IdeasResponse, Mood, Pace, RankedIdea, Transport, Weather } from '../../shared/types';
import {
  EmptyState, FilterChip, HostBadge, ICON, LoadingState, PageTitle, QRPanel, RecommendationCard, SecondaryButton, SourceIndicator, WeatherSummary,
  WeatherTimeline, ideaFacts, ideaIcon, weatherIcon,
} from '../design/components';
import type { useSpeechOutput } from './speech';

type Speak = ReturnType<typeof useSpeechOutput>;

// ---------- shared plan logic ----------

export const lower = (s: string) => (/^[A-Z][a-z]/.test(s) && !/^(Eilean|Plockton|Lochalsh|Dornie|Skye|Kyle)\b/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** One plan for today from the host's ideas and the forecast. Never invents times or distances. */
export function suggestion(weather: Weather | null, ideas: RankedIdea[]) {
  if (!ideas.length) return null;
  const parts = weather?.parts ?? [];
  const morning = parts.find((x) => x.label === 'Morning');
  const afternoon = parts.find((x) => x.label === 'Afternoon');
  const clearing = Boolean(morning?.wet && afternoon && !afternoon.wet);
  const sheltered = ideas.find((i) => i.weather === 'sheltered');
  const outdoor = ideas.find((i) => i.weather !== 'sheltered' && i.id !== sheltered?.id);
  const lead = weather?.headline ?? (weather?.wet ? 'A wet day' : weather?.wet === false ? 'A dry day' : null);
  if (clearing && sheltered && outdoor) {
    return { text: `${lead ? `${lead}. ` : ''}Best plan: ${lower(sheltered.title)} this morning, then ${lower(outdoor.title)} this afternoon.`, idea: outdoor, fit: 'Best this afternoon', pair: sheltered };
  }
  const top = ideas.find((i) => (weather?.wet ? i.weather !== 'dry' : true)) ?? ideas[0];
  return { text: `${lead ? `${lead}. ` : ''}Best plan: ${lower(top.title)}.`, idea: top, fit: null as string | null, pair: null as RankedIdea | null };
}

/** Morning and afternoon slots from ranked ideas: sheltered ideas go where the forecast is wet. */
export function dayPlan(weather: Weather | null, ideas: RankedIdea[]) {
  const parts = weather?.parts ?? [];
  const pool = [...ideas];
  const take = (wet?: boolean) => {
    let i = wet ? pool.findIndex((x) => x.weather === 'sheltered') : -1;
    if (i < 0) i = pool.findIndex((x) => (wet ? x.weather !== 'dry' : true));
    return i >= 0 ? pool.splice(i, 1)[0] : undefined;
  };
  const m = parts.find((p) => p.label === 'Morning');
  const a = parts.find((p) => p.label === 'Afternoon');
  const morning = take(m?.wet);
  const afternoon = take(a?.wet);
  const out: { label: string; part?: DayPart; idea: RankedIdea }[] = [];
  if (morning) out.push({ label: 'Morning', part: m, idea: morning });
  if (afternoon) out.push({ label: 'Afternoon', part: a, idea: afternoon });
  return out;
}

// ---------- 05 house guide ----------

const TOPICS: [RegExp, LucideIcon][] = [
  [/wi-?fi|internet|password|network/i, Wifi],
  [/heat|boiler|radiator|thermostat|fire|stove/i, Flame],
  [/music|speaker|amplifier|sonos|bluetooth/i, Music],
  [/tv|television|netflix|remote/i, Tv],
  [/kitchen|oven|hob|cook|dishwasher|coffee|kettle/i, Utensils],
  [/wash|laundry|dryer/i, WashingMachine],
  [/shower|bath|hot water|towel/i, Bath],
  [/bed|linen|sleep/i, Bed],
  [/boot|coat|wet gear/i, Shirt],
  [/bin|rubbish|recycl/i, Trash2],
  [/park|car|drive/i, ParkingSquare],
  [/check-?out|leaving|departure/i, LogOut],
  [/check-?in|key|lock|door/i, Key],
  [/contact|phone|emergenc/i, Phone],
];
export const topicIcon = (title: string): LucideIcon => TOPICS.find(([re]) => re.test(title))?.[1] ?? Info;

export function GuideView({ guide, entryId, speak, onOpen, onBack, onAsk }: {
  guide: GuideEntryPublic[]; entryId?: string; speak: Speak; onOpen: (id: string) => void; onBack: () => void; onAsk: (q?: string) => void;
}) {
  const [q, setQ] = useState('');
  const entry = entryId ? guide.find((g) => g.id === entryId) : undefined;
  if (entry) {
    const { intro, steps } = extractSteps(entry.body);
    const Icon = topicIcon(entry.title);
    const spoken = [steps.length ? intro : entry.body, ...steps.map((s, i) => `Step ${i + 1}. ${s}`)].join(' ');
    return (
      <main className="screen guide-entry">
        <button className="btn ghost back" onClick={onBack}>← House guide</button>
        <div className="entry-head">
          <span className="topic-icon"><Icon size={40} strokeWidth={1.3} aria-hidden /></span>
          <h1>{entry.title}</h1>
        </div>
        {steps.length ? (
          <>
            {intro && <p className="lead">{intro}</p>}
            <ol className="steps big">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </>
        ) : (
          <p className="lead" style={{ whiteSpace: 'pre-wrap' }}>{entry.body}</p>
        )}
        <SourceIndicator label={`${entry.sourceLabel} · updated ${new Date(entry.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`} />
        <div className="row actions">
          {'speechSynthesis' in window && (speak.speaking
            ? <button className="btn" onClick={speak.stop}><Square size={16} strokeWidth={2} aria-hidden /> Stop</button>
            : <button className="btn" onClick={() => speak.say(spoken)}><Volume2 size={20} strokeWidth={1.7} aria-hidden /> Read aloud</button>)}
          <button className="btn" onClick={() => onAsk(`I have a question about ${lower(entry.title)}`)}><MessageCircle size={20} strokeWidth={1.7} aria-hidden /> Still stuck? Ask</button>
        </div>
      </main>
    );
  }
  const hits = q.trim() ? lexicalSearch(q, guide.map((g) => ({ id: g.id, title: g.title, body: g.body }))).filter((h) => h.coverage > 0).map((h) => guide.find((g) => g.id === h.id)!) : guide;
  const titleHits = q.trim() ? guide.filter((g) => g.title.toLowerCase().includes(q.trim().toLowerCase()) && !hits.includes(g)) : [];
  const list = [...titleHits, ...hits];
  return (
    <main className="screen">
      <PageTitle title="House guide" intro="How everything works, written by your host." />
      {guide.length > 0 && (
        <label className="search">
          <Search size={22} strokeWidth={1.7} aria-hidden />
          <span className="sr-only">Search the house guide</span>
          <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, for example “heating”" autoComplete="off" />
        </label>
      )}
      {guide.length ? (
        list.length ? (
          <div className="guide-grid">
            {list.map((g) => {
              const Icon = topicIcon(g.title);
              return (
                <button key={g.id} className="guide-tile" onClick={() => onOpen(g.id)}>
                  <Icon size={32} strokeWidth={1.4} aria-hidden />
                  <span>{g.title}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState title="Nothing in the guide matches" body="Your host may not have written about this yet. The concierge can check with them for you." action={<button className="btn primary" onClick={() => onAsk(q)}>Ask concierge</button>} />
        )
      ) : (
        <EmptyState title="Nothing published yet" body="Your host is still writing the house guide. You can ask the concierge, and it will check with them." action={<button className="btn primary" onClick={() => onAsk()}>Ask concierge</button>} />
      )}
    </main>
  );
}

// ---------- 06 explore nearby ----------

export type Filter = 'all' | 'food' | 'outdoors' | 'stories' | 'rain';
const FILTERS: [Filter, string, LucideIcon][] = [
  ['all', 'All', Compass],
  ['food', 'Food & drink', Utensils],
  ['outdoors', 'Walks & outdoors', Footprints],
  ['stories', 'Places & stories', Landmark],
  ['rain', 'Rainy day', CloudRain],
];

export function Explore({ filter, data, offline, onFilter, onOpen, onAsk }: {
  filter: Filter; data: IdeasResponse | null; offline: boolean; onFilter: (f: Filter) => void; onOpen: (i: RankedIdea) => void; onAsk?: () => void;
}) {
  const ideas = (data?.ideas ?? []).filter((i) => (filter === 'all' ? true : filter === 'rain' ? i.weather !== 'dry' : i.moods.includes(filter as Mood)));
  const sorted = filter === 'rain' ? [...ideas].sort((a, b) => Number(b.weather === 'sheltered') - Number(a.weather === 'sheltered')) : ideas;
  const best = data ? suggestion(data.weather, data.ideas) : null;
  return (
    <main className="screen">
      <PageTitle centered title="Explore nearby" intro="Your host’s places and ideas for today." />
      <div className="chip-row centered" role="group" aria-label="Filter">
        {FILTERS.map(([f, label, Icon]) => <FilterChip key={f} icon={Icon} label={label} active={filter === f} onClick={() => onFilter(f)} />)}
      </div>
      <div className="explore">
        <div className="rec-list">
          {!data && (offline ? <EmptyState title="You’re offline" body="Local ideas need a connection." /> : <LoadingState text="Loading ideas" />)}
          {data && !sorted.length && <EmptyState title="Nothing here yet" body={data.ideas.length ? 'Your host hasn’t added ideas for this yet. Try another filter, or ask the concierge.' : 'Your host hasn’t added their local recommendations yet. Ask the concierge and it will check with them.'} action={onAsk && <button className="btn primary" onClick={onAsk}>Ask concierge</button>} />}
          {sorted.map((i) => <RecommendationCard key={i.id} idea={i} onOpen={() => onOpen(i)} />)}
        </div>
        {data && (
          <aside className="side" aria-labelledby="side-h">
            <h2 id="side-h">How today looks</h2>
            <WeatherTimeline weather={data.weather} bestFit={best ? lower(best.pair ? `${best.pair.title} + ${best.idea.title}` : best.idea.title) : undefined} />
            <ForecastSource weather={data.weather} />
          </aside>
        )}
      </div>
    </main>
  );
}

function ForecastSource({ weather }: { weather: Weather }) {
  return (
    <p className="meta">
      {weather.status === 'demo' ? 'Sample forecast' : weather.source}
      {weather.status !== 'unavailable' && `, ${new Date(weather.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}
    </p>
  );
}

// ---------- 07 place details ----------

export function IdeaDetail({ idea, weather, onSave, onBack, onAsk }: { idea: Idea | RankedIdea; weather: Weather | null; onSave: (i: Idea) => void; onBack: () => void; onAsk: (q: string) => void }) {
  const Icon = ideaIcon(idea);
  const facts = ideaFacts(idea);
  const WIcon = weather ? weatherIcon(weather) : Sun;
  return (
    <main className="screen place-detail">
      <button className="btn ghost back" onClick={onBack}>← Back</button>
      <div className="detail-layout">
        <article>
          <div className="detail-head">
            <span className="place-icon"><Icon size={56} strokeWidth={1.2} aria-hidden /></span>
            <span className="divider" aria-hidden />
            <div>
              <h1>{idea.title}</h1>
              <p className="support">{idea.place}</p>
            </div>
          </div>
          {'why' in idea && <p className="lead">{idea.why}</p>}
          <div className="host-tip">
            <div className="indicator verified"><Star size={18} strokeWidth={1.8} aria-hidden /> Your host says</div>
            <p>{idea.description}</p>
          </div>
          {idea.accessNote && <p><strong>Getting there.</strong> {idea.accessNote}</p>}
          <p className="support">Opening hours, availability and road conditions can change. Please check before you set out.</p>
        </article>
        <aside className="glance" aria-label="At a glance">
          <h2>At a glance</h2>
          <ul>
            {facts.map((f) => <li key={f.text}><f.icon size={24} strokeWidth={1.5} aria-hidden /> {f.text}</li>)}
            {weather && weather.status !== 'unavailable' && <li><WIcon size={24} strokeWidth={1.5} aria-hidden /> Today: {weather.headline ?? weather.condition}</li>}
          </ul>
          <div className="glance-actions">
            <button className="btn primary" onClick={() => onSave(idea)} aria-pressed={idea.saved}>
              {idea.saved ? <BookmarkCheck size={22} strokeWidth={1.7} aria-hidden /> : <Bookmark size={22} strokeWidth={1.7} aria-hidden />}
              {idea.saved ? 'Saved for this stay' : 'Save for this stay'}
            </button>
            {idea.directionsUrl && <SecondaryButton href={idea.directionsUrl} icon={Navigation}>Directions</SecondaryButton>}
            {idea.officialUrl && <SecondaryButton href={idea.officialUrl} icon={ExternalLink}>Official website</SecondaryButton>}
            <SecondaryButton icon={MessageCircle} onClick={() => onAsk(`Tell me more about ${idea.title}`)}>Ask about this</SecondaryButton>
          </div>
        </aside>
      </div>
    </main>
  );
}

// ---------- 08 host's favourites ----------

export function Favourites({ data, onOpen, onExplore }: { data: IdeasResponse | null; onOpen: (i: RankedIdea) => void; onExplore: () => void }) {
  const ideas = data?.ideas ?? [];
  const shown = ideas.filter((i) => !i.isDemo);
  const saved = ideas.filter((i) => i.saved);
  return (
    <main className="screen">
      <PageTitle title="Owner’s tips" intro="The places your host loves and would send a friend to." />
      {!data && <LoadingState text="Loading your host’s tips" />}
      {data && !shown.length && <EmptyState title="No tips yet" body="Your host hasn’t added any favourites yet. Ask the concierge and it will check with them." />}
      <div className="fav-list">
        {shown.map((i) => {
          const Icon = ideaIcon(i);
          return (
            <button key={i.id} className="fav" onClick={() => onOpen(i)}>
              <span className="rec-icon"><Icon size={34} strokeWidth={1.4} aria-hidden /></span>
              <span className="divider" aria-hidden />
              <span className="fav-body">
                <span className="rec-title"><h3>{i.title}</h3><HostBadge demo={i.isDemo} /></span>
                <span className="rec-meta">{i.place}</span>
                <span className="quote">{clip(i.description, 170)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {saved.length > 0 && (
        <section className="saved">
          <h2>Saved for this stay</h2>
          <div className="rec-list">{saved.map((i) => <RecommendationCard key={i.id} idea={i} onOpen={() => onOpen(i)} />)}</div>
        </section>
      )}
      {ideas.length > 0 && <div className="center-actions"><button className="btn" onClick={onExplore}><Compass size={20} strokeWidth={1.7} aria-hidden /> Explore everything nearby</button></div>}
    </main>
  );
}
const clip = (s: string, n: number) => {
  const t = s.replace(/^Demo text:[^.]*\.\s*/, '');
  return t.length > n ? `${t.slice(0, t.lastIndexOf(' ', n))}…` : t;
};

// ---------- 10 take it with you ----------

export function TakeItWithYouModal({ name, link, code, onClose }: { name: string; link: string | null; code: string | null; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="qr-h" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close btn ghost" onClick={onClose} aria-label="Close"><X size={28} strokeWidth={1.75} aria-hidden /></button>
        <span className="meta">{name}</span>
        <h2 id="qr-h">Take your concierge with you.</h2>
        <p className="support">Scan with your phone to access house information, local recommendations and your concierge while you’re out exploring.</p>
        {link ? (
          <>
            <QRPanel link={link} code={code} />
            <p className="support privacy">Your phone gets its own private conversation. It stops working when your stay ends, and nothing is shared with other guests.</p>
          </>
        ) : (
          <EmptyState title="Not available yet" body="Your host hasn’t set up this stay for phones yet. Everything here still works on the tablet." />
        )}
      </div>
    </div>
  );
}

// ---------- weather detail ----------

export function WeatherView({ load, onBack }: { load: () => Promise<WeatherDetail>; onBack: () => void }) {
  const [d, setD] = useState<WeatherDetail | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { load().then(setD).catch(() => setFailed(true)); }, []);
  const hourIcon = (x: { wet: boolean; condition: string }) => (x.wet ? CloudRain : /clear|sun|bright/i.test(x.condition) ? Sun : Cloud);
  const dayName = (iso: string, i: number) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { weekday: 'long' }));
  return (
    <main className="screen weather-view">
      <PageTitle title="Weather" intro="For the house, not where your phone is." onBack={onBack} />
      {!d && !failed && <LoadingState text="Loading the forecast" />}
      {(failed || d?.status === 'unavailable') && <EmptyState title="Forecast unavailable" body="The weather service isn’t responding right now. Please try again later." />}
      {d && d.status !== 'unavailable' && (
        <>
          {d.now && (
            <div className="wx-now">
              <span className="wx-temp">{d.now.tempC}°C</span>
              <span className="wx-cond">{d.now.condition}{d.now.windMph != null && ` · wind ${d.now.windMph} mph`}</span>
              {d.days[0]?.sunrise && <span className="wx-sun"><Sunrise size={22} strokeWidth={1.6} aria-hidden /> {d.days[0].sunrise} <Sunset size={22} strokeWidth={1.6} aria-hidden /> {d.days[0].sunset}</span>}
            </div>
          )}
          <h2>Next few hours</h2>
          <div className="wx-hours" role="list">
            {d.hours.map((x) => {
              const I = hourIcon(x);
              return (
                <div key={x.time} className="wx-hour" role="listitem">
                  <span className="meta">{x.time.slice(11, 16)}</span>
                  <I size={28} strokeWidth={1.5} aria-label={x.condition} />
                  <strong>{x.tempC}°</strong>
                  <span className="meta"><Droplets size={14} strokeWidth={1.8} aria-hidden /> {x.rainChance ?? '–'}%</span>
                  <span className="meta"><Wind size={14} strokeWidth={1.8} aria-hidden /> {x.windMph ?? '–'}</span>
                </div>
              );
            })}
          </div>
          <h2>Next few days</h2>
          <div className="wx-days">
            {d.days.map((x, i) => {
              const I = hourIcon(x);
              return (
                <div key={x.date} className="wx-day">
                  <strong className="wx-dname">{dayName(x.date, i)}</strong>
                  <span className="wx-dcond"><I size={26} strokeWidth={1.5} aria-hidden /> {x.condition}</span>
                  <span>{x.maxC ?? '–'}° / {x.minC ?? '–'}°</span>
                  <span className="meta"><Droplets size={14} strokeWidth={1.8} aria-hidden /> {x.rainChance ?? '–'}% · <Wind size={14} strokeWidth={1.8} aria-hidden /> {x.windMph ?? '–'} mph</span>
                  <span className="meta">{x.sunrise && `Sunrise ${x.sunrise} · sunset ${x.sunset}`}</span>
                </div>
              );
            })}
          </div>
          <p className="meta">{d.status === 'demo' ? 'Sample forecast (development mode)' : `${d.source}, updated ${new Date(d.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Wind in mph.`}</p>
        </>
      )}
    </main>
  );
}

// ---------- 12 idle and voice ----------

export function IdleScreen({ property, weather, plan, onWake }: { property: GuestProperty; weather: Weather | null; plan: string | null; onWake: () => void }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: property.timezone }).format(now));
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const evening = hour >= 20 || hour < 6;
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: property.timezone }).format(now);
  return (
    <div className={`idle ${evening ? 'evening' : ''}`} onClick={onWake} role="button" tabIndex={0} aria-label="Tap anywhere to begin" onKeyDown={(e) => e.key === 'Enter' && onWake()}>
      <div className="idle-top">
        <span className="idle-brand"><House {...ICON} aria-hidden /><span className="brand-divider" aria-hidden />{property.name}</span>
        <WeatherSummary weather={weather} />
      </div>
      <div>
        <div className="clock">{time}</div>
        <div className="greet">{greet}.</div>
        <div className="prompt">{evening ? 'Anything you need for tonight or tomorrow?' : 'What would you like to do today?'}</div>
        {plan && !evening && <div className="idle-plan"><MapPin size={22} strokeWidth={1.6} aria-hidden /> {plan}</div>}
      </div>
      <div className="idle-foot"><span className="tap-dot" aria-hidden /> Tap anywhere to begin</div>
    </div>
  );
}

export function VoiceOverlay({ text, onStop, onCancel }: { text: string; onStop: () => void; onCancel: () => void }) {
  return (
    <div className="voice" role="dialog" aria-label="Recording your question">
      <div className="voice-panel">
        <button className="voice-mic" onClick={onStop} aria-label="Stop recording">
          <span className="ring" aria-hidden />
          <Mic size={40} strokeWidth={1.6} aria-hidden />
        </button>
        <div className="voice-text">
          <strong><span className="wave" aria-hidden><i /><i /><i /><i /><i /></span> {text ? 'Recording. Got it so far:' : 'Recording. Speak now…'}</strong>
          <p>{text || 'Ask about the house, the area or your day.'}</p>
          <span className="support">Tap Stop when you’ve finished. You can check and edit the words before sending.</span>
        </div>
        <div className="voice-actions">
          <button className="btn primary" onClick={onStop}><Square size={16} strokeWidth={2} aria-hidden /> Stop</button>
          <button className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export { CircleHelp };
