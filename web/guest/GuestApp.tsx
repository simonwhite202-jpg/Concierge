// Guest experience for the house tablet and the guest's phone.
// Conversational first, navigational second. All data comes from the guest API.
import {
  ArrowRight, BookOpen, CalendarDays, CircleCheck, CloudRain, Compass, Footprints, House, KeyRound, MapPin, MessageCircle, Mountain, Navigation,
  RotateCcw, ShieldCheck, Smartphone, Sparkles, Square, Star, Sun, Umbrella, User, Utensils, Volume2, CircleAlert, type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractSteps, lexicalSearch } from '../../shared/text';
import type { Answer, GuestProperty, GuideEntryPublic, HostThreadItem, Idea, IdeasResponse, Mood, Pace, RankedIdea, StarterAction, Weather, WeatherDetail } from '../../shared/types';
import { api, ApiError, newKey, store } from '../api';
import { QR } from '../QR';
import {
  BottomNavigation, ChatComposer, HostBadge, ListLink, LoadingState, PageTitle, PrimaryButton, PropertyHeader, RecommendationCard, SourceIndicator,
  accentVars, ideaFacts, ideaIcon, type NavKey,
} from '../design/components';
import { ConciergeInput, DailySuggestion, QuickAccessGrid, SuggestedPrompts, WelcomeHeading, contextualPrompts, type HomePrompt } from './home';
import { CircleHelp, Explore, Favourites, GuideView, IdeaDetail, IdleScreen, TakeItWithYouModal, VoiceOverlay, WeatherView, dayPlan, lower, suggestion, topicIcon, type Filter } from './screens';
import { useSpeechInput, useSpeechOutput } from './speech';

interface Home {
  kind: 'tablet' | 'phone';
  property: GuestProperty;
  guide: GuideEntryPublic[];
  stay: { code: string | null; link: string } | null;
  modelMode: string;
}

type PlanChoice = { label: string; mood: Mood; pace: Pace };
const PLAN_CHOICES: PlanChoice[] = [
  { label: 'A relaxing day', mood: 'everything', pace: 'easy' },
  { label: 'Something outdoors', mood: 'outdoors', pace: 'easy' },
  { label: 'Exploring further afield', mood: 'stories', pace: 'full_day' },
  { label: 'Good food', mood: 'food', pace: 'easy' },
];

interface Turn {
  id: string;
  question: string;
  loading?: boolean;
  answer?: Answer;
  contacts?: GuestProperty['contacts'];
  ideas?: { data: IdeasResponse; mood: Mood; rain: boolean; lead?: string };
  guideList?: GuideEntryPublic[];
  plan?: { choice?: PlanChoice; data?: IdeasResponse };
  host?: { state: 'sending' | 'sent' | 'failed'; key: string; claimUrl?: string; error?: string };
}

type View =
  | { name: 'home' }
  | { name: 'ask' }
  | { name: 'explore'; filter: Filter }
  | { name: 'idea'; idea: Idea | RankedIdea; from: View }
  | { name: 'guide'; entryId?: string }
  | { name: 'favourites' }
  | { name: 'weather' };

const promptIcon = (action?: StarterAction, q = ''): LucideIcon =>
  action === 'ideas_food' ? Utensils : action === 'ideas_wet' ? CloudRain : action === 'ideas_today' ? CalendarDays : /heat|wifi|wi-fi|shower|oven|tv|music/i.test(q) ? House : MessageCircle;

const localHour = (tz: string) => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(new Date()));

export function GuestApp(props: { mode: 'tablet' | 'phone'; token: string; stayLink: string | null; stayCode?: string | null; onExpired: () => void; onReset: () => Promise<void> }) {
  const { mode, token } = props;
  const cacheKey = `home:${mode}`;
  const [home, setHome] = useState<Home | null>(store.json<Home>(cacheKey));
  const [offline, setOffline] = useState(false);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [view, setView] = useState<View>({ name: 'home' });
  const [all, setAll] = useState<IdeasResponse | null>(null);
  const [weather, setWeather] = useState<Weather | null>(null);
  const [thread, setThread] = useState<HostThreadItem[]>([]);
  const [idle, setIdle] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [welcomed, setWelcomed] = useState(mode === 'tablet' || Boolean(store.get('phone:welcomed')));
  const inputRef = useRef<HTMLInputElement>(null);
  const homeInputRef = useRef<HTMLInputElement>(null);
  const h = { 'x-guest-token': token };

  const call = useCallback(
    async <T,>(method: string, url: string, body?: unknown): Promise<T> => {
      try {
        const r = await api<T>(method, url, body, h);
        setOffline(false);
        return r;
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) setOffline(true);
        if (e instanceof ApiError && e.status === 401) props.onExpired();
        throw e;
      }
    },
    [token],
  );

  // ---- load
  const loadHome = useCallback(async () => {
    try {
      const r = await call<Home>('GET', '/api/guest/home');
      setHome(r);
      // Approved, guest-visible instructions are kept for offline browsing.
      store.set(cacheKey, JSON.stringify(r));
    } catch { /* cached copy stays on screen */ }
  }, [call]);
  const loadThread = useCallback(async () => {
    try { setThread((await call<{ thread: HostThreadItem[] }>('GET', '/api/guest/thread')).thread); } catch {}
  }, [call]);
  const loadIdeas = useCallback(async () => {
    try {
      const r = await call<IdeasResponse>('GET', '/api/guest/ideas?all=1&pace=full_day');
      setAll(r);
      setWeather(r.weather);
    } catch {
      setAll(null);
    }
  }, [call]);

  useEffect(() => { loadHome(); loadThread(); loadIdeas(); }, [token]);
  useEffect(() => {
    // The server caches the forecast for 30 minutes; this just keeps the screen current.
    const t = setInterval(loadIdeas, 30 * 60_000);
    return () => clearInterval(t);
  }, [loadIdeas]);
  // Host replies: phones check while anything is waiting; the tablet checks while a guest is chatting.
  useEffect(() => {
    const waiting = thread.some((t) => t.status === 'pending');
    if (mode === 'tablet' && !waiting) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadThread(); }, waiting ? 15_000 : 60_000);
    return () => clearInterval(t);
  }, [thread, mode]);
  useEffect(() => {
    const on = () => { setOffline(false); loadHome(); };
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [view.name, (view as any).entryId, (view as any).filter]);
  // Keep the newest message in view in the chat.
  useEffect(() => {
    if (view.name === 'ask' && turns.length) requestAnimationFrame(() => document.querySelector('.msgs > :last-child')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }, [turns.length, view.name]);

  // ---- speech (push to talk only; never listens in the background)
  const speakOut = useSpeechOutput();
  const mic = useSpeechInput((text) => setQuestion(text));
  const cancelVoice = () => { mic.stop(); setQuestion(''); };

  // ---- tablet idle
  const idleMs = (home?.property.settings.idleSeconds ?? 180) * 1000;
  const lastActive = useRef(Date.now());
  useEffect(() => {
    if (mode !== 'tablet') return;
    const bump = () => { lastActive.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      const busy = mic.listening || speakOut.speaking || turns.some((x) => x.loading || x.host?.state === 'sending');
      if (busy) lastActive.current = Date.now();
      if (!idle && Date.now() - lastActive.current > idleMs) startOver();
    }, 5000);
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t); };
  }, [mode, idleMs, idle, mic.listening, speakOut.speaking, turns]);

  const startOver = async () => {
    speakOut.stop();
    mic.stop();
    setIdle(true);
    setQrOpen(false);
    setTurns([]);
    setThread([]);
    setQuestion('');
    setView({ name: 'home' });
    // The next guest starts clean: new session, no visible conversation.
    await props.onReset();
  };

  const go = (v: View) => { speakOut.stop(); setView(v); };

  // ---- asking
  const patchTurn = (id: string, p: Partial<Turn>) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const addTurn = (t: Omit<Turn, 'id'>) => {
    const id = newKey();
    go({ name: 'ask' });
    setQuestion('');
    setTurns((x) => [...x, { id, ...t }]);
    return id;
  };

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text) return;
    mic.stop();
    const id = addTurn({ question: text, loading: true });
    if (offline || !navigator.onLine) {
      // No model answers while disconnected: only the saved, host-approved guide.
      patchTurn(id, { loading: false, answer: offlineAnswer(text, home?.guide ?? []) });
      return;
    }
    try {
      const r = await call<{ answer: Answer; contacts?: GuestProperty['contacts'] }>('POST', '/api/guest/ask', { question: text });
      patchTurn(id, { loading: false, answer: r.answer, contacts: r.contacts });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) patchTurn(id, { loading: false, answer: offlineAnswer(text, home?.guide ?? []) });
      else patchTurn(id, { loading: false, answer: { kind: 'unknown', text: 'Something went wrong. Please try again.', steps: [], sources: [], offerHost: false, urgent: false, mode: 'model' } });
    }
  };

  const noIdeas = (msg?: string): Answer => ({ kind: 'unknown', text: msg ?? 'Your host hasn’t added recommendations for that yet.', steps: [], sources: [], offerHost: true, urgent: false, mode: 'model' });

  const askIdeas = async (label: string, mood: Mood, rain = false, lead?: string) => {
    const id = addTurn({ question: label, loading: true });
    try {
      const qs = new URLSearchParams({ mood, transport: 'car', pace: 'easy', ...(rain ? { rain: '1' } : {}) });
      const data = await call<IdeasResponse>('GET', `/api/guest/ideas?${qs}`);
      if (!data.ideas.length) patchTurn(id, { loading: false, answer: noIdeas(data.emptyMessage) });
      else patchTurn(id, { loading: false, ideas: { data, mood, rain, lead } });
    } catch {
      patchTurn(id, { loading: false, answer: offlineAnswer(label, []) });
    }
  };

  const houseOverview = (label: string) => {
    const guide = home?.guide ?? [];
    if (!guide.length) addTurn({ question: label, answer: noIdeas('Your host hasn’t published the house guide yet.') });
    else addTurn({ question: label, guideList: guide });
  };

  const startPlan = () => addTurn({ question: 'Help me plan my day', plan: {} });
  const choosePlan = async (turnId: string, choice: PlanChoice) => {
    patchTurn(turnId, { plan: { choice }, loading: true });
    try {
      const data = await call<IdeasResponse>('GET', `/api/guest/ideas?${new URLSearchParams({ mood: choice.mood, pace: choice.pace, transport: 'car' })}`);
      patchTurn(turnId, { loading: false, plan: { choice, data } });
    } catch {
      patchTurn(turnId, { loading: false, plan: { choice, data: { weather: weather!, ideas: [], emptyMessage: 'I couldn’t load ideas just now. Check the connection and try again.' } } });
    }
  };

  const runPrompt = (pr: HomePrompt) => {
    const a = pr.action;
    if (a.kind === 'house') houseOverview(pr.label);
    else if (a.kind === 'plan') startPlan();
    else if (a.kind === 'host') askIdeas(pr.label, 'everything', false, 'Here’s what your host recommends.');
    else askIdeas(pr.label, a.mood, a.rain);
  };

  const starter = (s: { question: string; action?: StarterAction }) =>
    s.action === 'ideas_food' ? askIdeas(s.question, 'food') : s.action === 'ideas_wet' ? askIdeas(s.question, 'everything', true) : s.action === 'ideas_today' ? askIdeas(s.question, 'everything') : ask(s.question);

  const askHost = async (turnId: string) => {
    const turn = turns.find((t) => t.id === turnId)!;
    const key = turn.host?.key ?? newKey(); // same key on retry → one request
    patchTurn(turnId, { host: { state: 'sending', key } });
    try {
      const r = await call<{ claimUrl?: string }>('POST', '/api/guest/host', { question: turn.question, idempotencyKey: key });
      patchTurn(turnId, { host: { state: 'sent', key, claimUrl: r.claimUrl } });
      loadThread();
    } catch (e) {
      patchTurn(turnId, { host: { state: 'failed', key, error: (e as Error).message } });
    }
  };

  const toggleSave = async (idea: Idea) => {
    const saved = !idea.saved;
    try {
      await call('POST', '/api/guest/saved', { ideaId: idea.id, saved });
      const upd = <T extends Idea>(i: T): T => (i.id === idea.id ? { ...i, saved } : i);
      setAll((r) => (r ? { ...r, ideas: r.ideas.map(upd) } : r));
      setView((v) => (v.name === 'idea' ? { ...v, idea: { ...v.idea, saved } } : v));
    } catch {}
  };

  const p = home?.property;
  const style = useMemo(() => accentVars(p?.branding.primary), [p?.branding.primary]);

  if (!home || !p) {
    return <div className="center-page muted">{offline ? 'You’re offline. Connect to Wi-Fi to load the house guide.' : <LoadingState text="Opening your concierge" />}</div>;
  }

  const stayLink = home.stay?.link ?? props.stayLink;
  const stayCode = home.stay?.code ?? props.stayCode ?? null;
  const prompts = p.settings.starterPrompts ?? [];
  const hour = localHour(p.timezone);
  const openIdea = (idea: Idea | RankedIdea) => go({ name: 'idea', idea, from: view });
  const ideas = all?.ideas ?? [];

  if (idle) {
    return (
      <div style={style}>
        <IdleScreen property={p} weather={weather} plan={ideas.length ? suggestion(weather, ideas)?.text ?? null : null} onWake={() => { lastActive.current = Date.now(); setIdle(false); }} />
      </div>
    );
  }

  const header = (
    <PropertyHeader
      name={p.name}
      symbol={p.branding.symbol}
      weather={weather}
      offline={offline}
      onHome={() => go({ name: 'home' })}
      onWeather={() => go({ name: 'weather' })}
      actions={
        view.name === 'ask' ? <span className="verified-pill"><CircleCheck size={22} strokeWidth={1.75} aria-hidden /> Owner verified info</span>
          : mode === 'tablet' ? <button className="ph-action" onClick={() => setQrOpen(true)}><Smartphone size={22} strokeWidth={1.75} aria-hidden /> Take it with you</button>
          : null
      }
    />
  );

  if (mode === 'phone' && !welcomed) {
    return (
      <div className="guest" style={style}>
        {header}
        <PhoneLanding
          code={stayCode}
          onContinue={() => { store.set('phone:welcomed', '1'); setWelcomed(true); }}
          onAsk={(fn) => { store.set('phone:welcomed', '1'); setWelcomed(true); fn(); }}
          actions={{ guide: () => go({ name: 'guide' }), today: () => askIdeas('Where should we go today?', 'everything'), tips: () => go({ name: 'favourites' }) }}
        />
      </div>
    );
  }

  const navKey: NavKey | null = view.name === 'home' ? 'home' : view.name === 'ask' ? 'ask' : view.name === 'explore' || view.name === 'idea' || view.name === 'favourites' ? 'explore' : view.name === 'guide' ? 'house' : null;

  return (
    <div className={`guest ${mode} has-nav`} style={style}>
      {header}

      {view.name === 'home' && (
        <main className="screen guest-home">
          <section className="hero-row">
            <WelcomeHeading welcome={p.branding.welcome || 'Make yourself at home.'} intro={p.branding.tagline || 'Your personal concierge for the house, the local area and your stay.'} />
            <div className="hero-ask">
              <ConciergeInput value={question} onChange={setQuestion} onSubmit={() => ask(question)} mic={mic} inputRef={homeInputRef} />
              <SuggestedPrompts prompts={contextualPrompts(hour, weather)} onPick={runPrompt} />
            </div>
          </section>
          <QuickAccessGrid
            onOpen={(k) => (k === 'guide' ? go({ name: 'guide' }) : k === 'explore' ? go({ name: 'explore', filter: 'all' }) : k === 'food' ? go({ name: 'explore', filter: 'food' }) : startPlan())}
          />
          <DailySuggestion
            weather={weather}
            ideas={ideas}
            hour={hour}
            onExplore={(d) => {
              if (!d.idea) return startPlan();
              const rest = ideas.filter((i) => i.id !== d.idea!.id && i.id !== d.pair?.id);
              const list = [...(d.pair ? [d.pair] : []), d.idea, ...rest].slice(0, 3);
              const id = addTurn({ question: 'Tell me more about today’s suggestion' });
              patchTurn(id, { ideas: { data: { weather: weather!, ideas: list }, mood: 'everything', rain: Boolean(weather?.wet), lead: d.headline } });
            }}
          />
        </main>
      )}

      {view.name === 'ask' && (
        <main className="screen chat">
          <PageTitle title="Ask concierge" />
          <div className="msgs" aria-live="polite">
            {thread.filter((t) => !turns.some((x) => x.question === t.question)).map((t) => (
              <HostThreadPair key={t.id} item={t} />
            ))}
            {turns.length === 0 && thread.length === 0 && (
              <div className="chat-empty">
                <ConciergeSays>
                  <p>Hello. Ask me anything about the house, the area or what to do today. I’ll answer from what your host has written, and ask them if I don’t know.</p>
                </ConciergeSays>
              </div>
            )}
            {turns.map((t) => (
              <TurnView
                key={t.id}
                turn={t}
                mode={mode}
                speak={speakOut}
                weather={weather}
                hostReplies={thread.find((x) => x.question === t.question)?.replies ?? []}
                onAskHost={() => askHost(t.id)}
                onContinue={() => inputRef.current?.focus()}
                onOpenIdea={openIdea}
                onOpenGuide={(entryId) => go({ name: 'guide', entryId })}
                onPlan={(c) => choosePlan(t.id, c)}
              />
            ))}
          </div>
          {!turns.some((t) => t.loading || (t.plan && !t.plan.choice)) && (
            <FollowUps
              last={turns[turns.length - 1]}
              prompts={prompts.filter((s) => !turns.some((t) => t.question === s.question))}
              guideCount={home.guide.length}
              onPrompt={starter}
              onAsk={ask}
              onRain={() => askIdeas('What can we do in the rain?', 'everything', true)}
              onExplore={(f) => go({ name: 'explore', filter: f })}
              onGuide={() => go({ name: 'guide' })}
            />
          )}
          {mode === 'tablet' && turns.length > 0 && (
            <div className="chat-foot">
              <button className="btn ghost" onClick={startOver}><RotateCcw size={18} strokeWidth={1.8} aria-hidden /> Start over</button>
            </div>
          )}
          <ChatComposer value={question} onChange={setQuestion} onSubmit={() => ask(question)} mic={mic} inputRef={inputRef} />
        </main>
      )}

      {view.name === 'explore' && <Explore filter={view.filter} data={all} offline={offline} onFilter={(filter) => setView({ ...view, filter })} onOpen={openIdea} onAsk={() => go({ name: 'ask' })} />}
      {view.name === 'idea' && <IdeaDetail idea={view.idea} weather={weather} onSave={toggleSave} onBack={() => go(view.from)} onAsk={(q) => ask(q)} />}
      {view.name === 'guide' && (
        <GuideView
          guide={home.guide}
          entryId={view.entryId}
          speak={speakOut}
          onOpen={(entryId) => go({ name: 'guide', entryId })}
          onBack={() => go(view.entryId ? { name: 'guide' } : { name: 'home' })}
          onAsk={(q) => { go({ name: 'ask' }); if (q) setQuestion(q); setTimeout(() => inputRef.current?.focus(), 60); }}
        />
      )}
      {view.name === 'favourites' && <Favourites data={all} onOpen={openIdea} onExplore={() => go({ name: 'explore', filter: 'all' })} />}
      {view.name === 'weather' && <WeatherView load={() => call<WeatherDetail>('GET', '/api/guest/weather/detail')} onBack={() => go({ name: 'home' })} />}

      {mic.listening && <VoiceOverlay text={question} onStop={mic.stop} onCancel={cancelVoice} />}
      {qrOpen && <TakeItWithYouModal name={p.name} link={stayLink} code={stayCode} onClose={() => setQrOpen(false)} />}

      <BottomNavigation
        current={navKey}
        onGo={(k) => go(k === 'home' ? { name: 'home' } : k === 'ask' ? { name: 'ask' } : k === 'explore' ? { name: 'explore', filter: 'all' } : { name: 'guide' })}
      />
    </div>
  );
}

function offlineAnswer(question: string, guide: GuideEntryPublic[]): Answer {
  const [hit] = lexicalSearch(question, guide.map((g) => ({ id: g.id, title: g.title, body: g.body })));
  const entry = hit && hit.coverage >= 0.5 ? guide.find((g) => g.id === hit.id) : undefined;
  if (!entry) return { kind: 'unknown', text: 'You’re offline and I can’t find that in the saved house guide. Try again when you’re connected.', steps: [], sources: [], offerHost: true, urgent: false, mode: 'offline' };
  const { intro, steps } = extractSteps(entry.body);
  return { kind: 'answered', text: steps.length ? intro : entry.body, steps, sources: [{ id: entry.id, label: `${entry.sourceLabel} (saved copy)` }], offerHost: false, urgent: false, mode: 'offline' };
}

// ---------- phone ----------

function PhoneLanding({ code, onContinue, onAsk, actions }: { code: string | null; onContinue: () => void; onAsk: (fn: () => void) => void; actions: { guide: () => void; today: () => void; tips: () => void } }) {
  return (
    <main className="screen m-landing">
      <h1>Take your concierge with you</h1>
      <p className="lede">House help, local tips and owner recommendations on your phone.</p>
      {code && (
        <div className="code-row">
          <KeyRound size={28} strokeWidth={1.5} aria-hidden />
          <span className="support">Property code</span>
          <span className="divider" aria-hidden />
          <strong className="code-value">{code}</strong>
        </div>
      )}
      <PrimaryButton onClick={onContinue} arrow wide>Continue as guest</PrimaryButton>
      <p className="support center">No app or account needed. This page works in your browser for the length of your stay.</p>
      <hr className="rule" />
      <h2>What you can ask</h2>
      <div className="link-list">
        <ListLink icon={House} label="How do I use the house?" onClick={() => onAsk(actions.guide)} />
        <ListLink icon={MapPin} label="Where should we go today?" onClick={() => onAsk(actions.today)} />
        <ListLink icon={Star} label="What does the owner recommend?" onClick={() => onAsk(actions.tips)} />
      </div>
    </main>
  );
}

// ---------- chat ----------

function ConciergeSays({ children }: { children: React.ReactNode }) {
  return (
    <div className="msg-row concierge">
      <span className="avatar" aria-hidden><Sparkles size={26} strokeWidth={1.4} /></span>
      <div className="msg-concierge">{children}</div>
    </div>
  );
}

function GuestSays({ children }: { children: React.ReactNode }) {
  return (
    <div className="msg-row guest-row">
      <div className="msg-guest">{children}</div>
      <span className="avatar" aria-hidden><User size={26} strokeWidth={1.4} /></span>
    </div>
  );
}

function HostReply({ body, at }: { body: string; at?: string }) {
  return (
    <div className="msg-row concierge">
      <span className="avatar host" aria-hidden><House size={24} strokeWidth={1.5} /></span>
      <div className="from-host">
        <div className="indicator verified"><ShieldCheck size={18} strokeWidth={1.8} aria-hidden /> A reply from your host{at && ` · ${new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}</div>
        <p>{body}</p>
      </div>
    </div>
  );
}

function HostThreadPair({ item }: { item: HostThreadItem }) {
  return (
    <>
      <GuestSays>{item.question}</GuestSays>
      {item.replies.length ? item.replies.map((r) => <HostReply key={r.id} body={r.body} at={r.createdAt} />) : (
        <ConciergeSays><div className="status-line"><CircleCheck size={22} strokeWidth={1.8} aria-hidden /><div><strong>Message sent to your host</strong><p className="support">Their reply will appear here.</p></div></div></ConciergeSays>
      )}
    </>
  );
}

function PlaceCard({ idea, onOpen }: { idea: RankedIdea; onOpen: () => void }) {
  const Icon = ideaIcon(idea);
  const facts = ideaFacts(idea).slice(0, 2);
  return (
    <button className="place-card" onClick={onOpen}>
      <span className="place-icon"><Icon size={52} strokeWidth={1.2} aria-hidden /></span>
      <span className="divider" aria-hidden />
      <span className="place-body">
        <h3>{idea.title}</h3>
        <span className="facts">
          {idea.place && <span className="fact"><MapPin size={22} strokeWidth={1.5} aria-hidden />{idea.place}</span>}
          {facts.map((f) => <span key={f.text} className="fact"><f.icon size={22} strokeWidth={1.5} aria-hidden />{f.text}</span>)}
          <HostBadge demo={idea.isDemo} />
        </span>
      </span>
    </button>
  );
}

function TurnView({ turn, mode, speak, weather, hostReplies, onAskHost, onContinue, onOpenIdea, onOpenGuide, onPlan }: {
  turn: Turn; mode: 'tablet' | 'phone'; speak: ReturnType<typeof useSpeechOutput>; weather: Weather | null; hostReplies: HostThreadItem['replies'];
  onAskHost: () => void; onContinue: () => void; onOpenIdea: (i: Idea) => void; onOpenGuide: (id: string) => void; onPlan: (c: PlanChoice) => void;
}) {
  const a = turn.answer;
  const spoken = a ? [a.text, ...a.steps.map((s, i) => `Step ${i + 1}. ${s}`)].join(' ') : '';
  const unknown = a && (a.kind === 'unknown' || a.offerHost);
  const ideas = turn.ideas?.data.ideas ?? [];
  const top = ideas[0];
  return (
    <>
      <GuestSays>{turn.question}</GuestSays>
      {turn.guideList && (
        <ConciergeSays>
          <p>Here’s what your host has written about the house. Pick a topic, or ask me about anything specific.</p>
          <div className="topic-chips">
            {turn.guideList.map((g) => {
              const I = topicIcon(g.title);
              return <button key={g.id} className="prompt-chip" onClick={() => onOpenGuide(g.id)}><I size={20} strokeWidth={1.75} aria-hidden />{g.title}</button>;
            })}
          </div>
        </ConciergeSays>
      )}

      {turn.plan && (
        <>
          <ConciergeSays>
            <p>Happy to help{weather?.headline ? `. ${weather.headline} today` : ''}. Would you prefer a relaxing day, something outdoors, or exploring further afield?</p>
            {!turn.plan.choice && (
              <div className="topic-chips">
                {PLAN_CHOICES.map((c) => <button key={c.label} className="prompt-chip" onClick={() => onPlan(c)}>{c.label}</button>)}
              </div>
            )}
          </ConciergeSays>
          {turn.plan.choice && <GuestSays>{turn.plan.choice.label}</GuestSays>}
          {turn.plan.data && <PlanReply data={turn.plan.data} onOpen={onOpenIdea} onAskHost={onAskHost} />}
        </>
      )}

      {turn.loading && <ConciergeSays><LoadingState /></ConciergeSays>}

      {turn.ideas && (
        <>
          <ConciergeSays>
            {top ? (
              turn.ideas.lead ? (
                <p>{turn.ideas.lead} {turn.ideas.lead.includes(top.title) ? '' : `I’d start with ${lower(top.title)}.`}</p>
              ) : (
                <p>
                  {turn.ideas.mood === 'food' ? (new Date().getHours() >= 16 ? 'For tonight, I’d choose ' : 'For something to eat, I’d choose ') : turn.ideas.rain ? 'For a wet day, I’d choose ' : 'For today, I’d choose '}
                  {lower(top.title)}, because {top.why.replace(/^Suggested because /, '')}
                </p>
              )
            ) : (
              <p>{turn.ideas.data.emptyMessage ?? 'Your host hasn’t added ideas for that yet.'}</p>
            )}
          </ConciergeSays>
          {top && <PlaceCard idea={top} onOpen={() => onOpenIdea(top)} />}
          {ideas.length > 1 && (
            <div className="also">
              <span className="support">Also worth a look</span>
              {ideas.slice(1).map((i) => <RecommendationCard key={i.id} idea={i} onOpen={() => onOpenIdea(i)} />)}
            </div>
          )}
        </>
      )}

      {a && (
        <ConciergeSays>
          {a.urgent && (
            <div className="urgent" role="alert">
              <CircleAlert size={22} strokeWidth={1.8} aria-hidden />
              <div>
                <strong>If this is urgent:</strong> {turn.contacts?.emergency ?? 'For fire, medical or police emergencies dial 999.'} {turn.contacts?.urgentText}{' '}
                {turn.contacts?.phone && <a href={`tel:${turn.contacts.phone.replace(/\s/g, '')}`}>{turn.contacts.phone}</a>}
              </div>
            </div>
          )}
          {unknown && a.kind === 'unknown' ? (
            <>
              <p className="lead">Let me check that for you.</p>
              <p className="support">{a.text === 'Something went wrong. Please try again.' ? a.text : 'Your host hasn’t written about this yet, so I won’t guess. I can send your question to them.'}</p>
            </>
          ) : (
            <>
              {a.text && <p className="lead">{a.text}</p>}
              {a.steps.length > 0 && <ol className="steps">{a.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
              {a.kind === 'partial' && (
                <div className="indicator confirm"><CircleHelp size={18} strokeWidth={1.8} aria-hidden /> Closest match in the house guide{a.sources[0] ? ` (${a.sources[0].label})` : ''}. Your host hasn’t confirmed it covers this.</div>
              )}
              {a.sources.length > 0 && a.kind === 'answered' && <SourceIndicator label={a.sources.map((s) => s.label).join(' · ') + (a.mode === 'offline' ? ' · offline' : '')} />}
            </>
          )}
          {!turn.host && (
            <div className="msg-actions">
              {unknown || a.kind !== 'answered' ? (
                <>
                  <button className="btn primary" onClick={onAskHost}><MessageCircle size={20} strokeWidth={1.7} aria-hidden /> Ask your host</button>
                  <button className="btn" onClick={onContinue}>Continue chatting</button>
                </>
              ) : (
                <>
                  {'speechSynthesis' in window && (speak.speaking
                    ? <button className="btn" onClick={speak.stop}><Square size={16} strokeWidth={2} aria-hidden /> Stop</button>
                    : <button className="btn" onClick={() => speak.say(spoken)}><Volume2 size={20} strokeWidth={1.7} aria-hidden /> Read aloud</button>)}
                  <button className="btn ghost" onClick={onAskHost}>Not quite? Ask your host</button>
                </>
              )}
            </div>
          )}
          {turn.host?.state === 'sending' && <LoadingState text="Sending to your host" />}
          {turn.host?.state === 'failed' && (
            <div className="banner danger">
              <span>Not sent yet. {turn.host.error}</span>
              <button className="btn small" onClick={onAskHost}>Try again</button>
            </div>
          )}
          {turn.host?.state === 'sent' && (
            <div className="status-line">
              <CircleCheck size={22} strokeWidth={1.8} aria-hidden />
              <div>
                <strong>Message sent to your host</strong>
                <p className="support">{mode === 'phone' ? 'Their reply will appear here. You don’t need to keep this page open.' : 'Scan the code to get their reply privately on your phone.'}</p>
                {mode === 'tablet' && turn.host.claimUrl && (
                  <div className="claim">
                    <div className="qr-small"><QR value={turn.host.claimUrl} label="QR code to follow your host's reply on your phone" /></div>
                    <span className="support">This code works once and keeps the reply private to you.</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </ConciergeSays>
      )}
      {hostReplies.map((r) => <HostReply key={r.id} body={r.body} at={r.createdAt} />)}
    </>
  );
}

function PlanReply({ data, onOpen, onAskHost }: { data: IdeasResponse; onOpen: (i: Idea) => void; onAskHost: () => void }) {
  const plan = dayPlan(data.weather, data.ideas);
  if (!plan.length) {
    return (
      <ConciergeSays>
        <p>{data.emptyMessage ?? 'None of your host’s ideas fit that today.'}</p>
        <div className="msg-actions"><button className="btn primary" onClick={onAskHost}><MessageCircle size={20} strokeWidth={1.7} aria-hidden /> Ask your host</button></div>
      </ConciergeSays>
    );
  }
  return (
    <>
      <ConciergeSays>
        <p>
          Here’s a simple plan from your host’s recommendations
          {data.weather.status !== 'unavailable' && data.weather.headline ? `, fitted around the forecast (${data.weather.headline.toLowerCase()})` : ''}.
          Check opening hours before you set out.
        </p>
      </ConciergeSays>
      <div className="plan-slots">
        {plan.map(({ label, part, idea }) => {
          const PI = part ? (part.wet ? CloudRain : Sun) : CalendarDays;
          return (
            <div className="slot" key={label}>
              <div className="slot-when">
                <strong>{label}</strong>
                {part && <span className="support"><PI size={18} strokeWidth={1.75} aria-hidden /> {part.wet ? 'Wet' : part.condition}</span>}
              </div>
              <RecommendationCard idea={idea} onOpen={() => onOpen(idea)} />
            </div>
          );
        })}
      </div>
    </>
  );
}

function FollowUps({ last, prompts, guideCount, onPrompt, onAsk, onRain, onExplore, onGuide }: {
  last?: Turn; prompts: { label: string; question: string; action?: StarterAction }[]; guideCount: number;
  onPrompt: (s: { question: string; action?: StarterAction }) => void; onAsk: (q: string) => void; onRain: () => void; onExplore: (f: Filter) => void; onGuide: () => void;
}) {
  let items: { icon: LucideIcon; label: string; run: () => void }[];
  if (last?.ideas) {
    const food = last.ideas.mood === 'food';
    items = [
      food ? { icon: CalendarDays, label: 'Book a table?', run: () => onAsk('Do we need to book a table?') } : { icon: Navigation, label: 'How do we get there?', run: () => onAsk('How do we get there?') },
      { icon: Umbrella, label: 'Something for the rain?', run: onRain },
      { icon: Utensils, label: food ? 'Lunch ideas?' : 'Where should we eat?', run: () => onExplore('food') },
      { icon: MapPin, label: 'Other nearby options?', run: () => onExplore(food ? 'food' : 'all') },
    ];
  } else {
    items = prompts.slice(0, 3).map((s) => ({ icon: promptIcon(s.action, s.question), label: s.label, run: () => onPrompt(s) }));
    if (guideCount) items.push({ icon: BookOpen, label: 'Browse the house guide', run: onGuide });
  }
  if (!items.length) return null;
  return (
    <div className="followups" aria-label="Suggested questions">
      {items.slice(0, 4).map((i) => (
        <button key={i.label} className="followup" onClick={i.run}>
          <i.icon size={28} strokeWidth={1.5} aria-hidden />
          <span>{i.label}</span>
        </button>
      ))}
    </div>
  );
}

