import { useCallback, useEffect, useRef, useState } from 'react';
import { extractSteps, lexicalSearch } from '../../shared/text';
import type { Answer, GuestProperty, GuideEntryPublic, HostThreadItem, Idea, IdeasResponse, Mood, Pace, RankedIdea, Transport } from '../../shared/types';
import { api, ApiError, newKey, store } from '../api';
import { QR } from '../QR';
import { useSpeechInput, useSpeechOutput } from './speech';

interface Home {
  kind: 'tablet' | 'phone';
  property: GuestProperty;
  guide: GuideEntryPublic[];
  modelMode: string;
}

interface Turn {
  id: string;
  question: string;
  loading?: boolean;
  answer?: Answer;
  contacts?: GuestProperty['contacts'];
  ideas?: IdeasResponse;
  host?: { state: 'sending' | 'sent' | 'failed'; key: string; claimUrl?: string; error?: string };
}

type View = { name: 'home' } | { name: 'idea'; idea: Idea | RankedIdea } | { name: 'guide' };

const MOODS: [Mood, string][] = [['everything', 'A little of everything'], ['food', 'Food & slow moments'], ['outdoors', 'Fresh air & scenery'], ['stories', 'Places & stories']];
const TRANSPORT: [Transport, string][] = [['car', 'Car'], ['on_foot', 'On foot / nearby']];
const PACE: [Pace, string][] = [['easy', 'Keep it easy'], ['full_day', 'Make a day of it']];

export function GuestApp(props: { mode: 'tablet' | 'phone'; token: string; stayLink: string | null; onExpired: () => void; onReset: () => Promise<void> }) {
  const { mode, token } = props;
  const cacheKey = `home:${mode}`;
  const [home, setHome] = useState<Home | null>(store.json<Home>(cacheKey));
  const [offline, setOffline] = useState(false);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [view, setView] = useState<View>({ name: 'home' });
  const [prefs, setPrefs] = useState<{ mood: Mood; transport: Transport; pace: Pace }>({ mood: 'everything', transport: 'car', pace: 'easy' });
  const [ideas, setIdeas] = useState<IdeasResponse | null>(null);
  const [thread, setThread] = useState<HostThreadItem[]>([]);
  const [framed, setFramed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => { loadHome(); loadThread(); }, [token]);
  useEffect(() => {
    const q = new URLSearchParams(prefs as any).toString();
    call<IdeasResponse>('GET', `/api/guest/ideas?${q}`).then(setIdeas).catch(() => setIdeas(null));
  }, [prefs.mood, prefs.transport, prefs.pace]);
  // Phones check for host replies while anything is waiting.
  useEffect(() => {
    if (mode !== 'phone') return;
    const waiting = thread.some((t) => t.status === 'pending');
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

  // ---- speech
  const speakOut = useSpeechOutput();
  const mic = useSpeechInput((text) => setQuestion(text));

  // ---- tablet idle → photo frame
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
      if (!framed && Date.now() - lastActive.current > idleMs) enterFrame();
    }, 5000);
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t); };
  }, [mode, idleMs, framed, mic.listening, speakOut.speaking, turns]);

  const enterFrame = async () => {
    speakOut.stop();
    mic.stop();
    setFramed(true);
    setTurns([]);
    setThread([]);
    setQuestion('');
    setView({ name: 'home' });
    window.scrollTo(0, 0);
    // The next guest starts clean: new session, no visible conversation.
    await props.onReset();
  };

  // ---- asking
  const ask = async (q: string) => {
    const text = q.trim();
    if (!text) return;
    setQuestion('');
    setView({ name: 'home' });
    const id = newKey();
    setTurns((t) => [...t, { id, question: text, loading: true }]);
    const patch = (p: Partial<Turn>) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));
    try {
      const r = await call<{ answer: Answer; contacts?: GuestProperty['contacts'] }>('POST', '/api/guest/ask', { question: text });
      patch({ loading: false, answer: r.answer, contacts: r.contacts });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) patch({ loading: false, answer: offlineAnswer(text, home?.guide ?? []) });
      else patch({ loading: false, answer: { kind: 'unknown', text: 'Something went wrong. Please try again.', steps: [], sources: [], offerHost: false, urgent: false, mode: 'model' } });
    }
  };

  const rainyDay = async (label: string) => {
    setView({ name: 'home' });
    const id = newKey();
    setTurns((t) => [...t, { id, question: label, loading: true }]);
    try {
      const r = await call<IdeasResponse>('GET', `/api/guest/ideas?${new URLSearchParams({ ...prefs, rain: '1' } as any)}`);
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, loading: false, ideas: r } : x)));
    } catch {
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, loading: false, answer: offlineAnswer(label, []) } : x)));
    }
  };

  const askHost = async (turnId: string) => {
    const turn = turns.find((t) => t.id === turnId)!;
    const key = turn.host?.key ?? newKey(); // same key on retry → one request
    setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, host: { state: 'sending', key } } : x)));
    try {
      const r = await call<{ claimUrl?: string }>('POST', '/api/guest/host', { question: turn.question, idempotencyKey: key });
      setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, host: { state: 'sent', key, claimUrl: r.claimUrl } } : x)));
      loadThread();
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, host: { state: 'failed', key, error: (e as Error).message } } : x)));
    }
  };

  const toggleSave = async (idea: Idea) => {
    const saved = !idea.saved;
    try {
      await call('POST', '/api/guest/saved', { ideaId: idea.id, saved });
      const upd = (i: any) => (i.id === idea.id ? { ...i, saved } : i);
      setIdeas((r) => (r ? { ...r, ideas: r.ideas.map(upd) } : r));
      setView((v) => (v.name === 'idea' ? { name: 'idea', idea: { ...v.idea, saved } } : v));
    } catch {}
  };

  if (!home) {
    return <div className="center-page muted">{offline ? 'You’re offline. Connect to Wi-Fi to load the house guide.' : 'Loading…'}</div>;
  }
  const p = home.property;
  const b = p.branding;
  const style = { '--primary': b.primary || undefined, '--accent': b.accent || undefined } as React.CSSProperties;

  if (framed) {
    return (
      <PhotoFrame
        property={p}
        idea={ideas?.ideas[0] ?? null}
        onExplore={(idea) => { setFramed(false); lastActive.current = Date.now(); if (idea) setView({ name: 'idea', idea }); }}
        onAsk={() => { setFramed(false); lastActive.current = Date.now(); setTimeout(() => inputRef.current?.focus(), 50); }}
      />
    );
  }

  return (
    <div className="guest" style={style}>
      <header className="masthead">
        <div className="monogram" aria-hidden>{b.monogram || 'C/H'}</div>
        <div>
          <div className="wordmark">{b.wordmark || p.name}</div>
          <div className="welcome">{b.welcome || 'Make yourself at home.'}</div>
        </div>
        <div className="spacer" />
        {view.name !== 'home' && <button className="btn small" onClick={() => setView({ name: 'home' })}>← Back</button>}
        {mode === 'tablet' && view.name === 'home' && turns.length > 0 && <button className="btn small" onClick={enterFrame}>Start over</button>}
      </header>

      {offline && <div className="banner" role="status" style={{ marginBottom: '1em' }}>You’re offline. You can still browse the saved house guide; anything you send will wait for you to try again.</div>}

      {view.name === 'idea' && <IdeaDetail idea={view.idea} onSave={toggleSave} />}
      {view.name === 'guide' && <GuideBrowser guide={home.guide} />}

      {view.name === 'home' && (
        <div className={`guest-grid ${mode === 'tablet' ? 'two' : ''}`}>
          <section className="page ask-page" aria-labelledby="ask-h">
            <h1 id="ask-h">What would you like to know?</h1>
            <p className="standfirst">{b.tagline || 'House questions, local ideas and a little help choosing what to do today.'}</p>
            <form className="ask" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
              <label className="sr-only" htmlFor="q">Your question</label>
              <input id="q" ref={inputRef} type="text" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={mic.listening ? 'Listening…' : 'Type your question'} autoComplete="off" enterKeyHint="send" />
              {mic.supported && !mic.denied && (
                <button type="button" className={`icon-btn ${mic.listening ? 'live' : ''}`} onClick={mic.listening ? mic.stop : mic.start} aria-pressed={mic.listening} aria-label={mic.listening ? 'Stop listening' : 'Speak your question'}>
                  <MicIcon />
                </button>
              )}
              <button className="btn primary" disabled={!question.trim()}>Ask</button>
            </form>
            {mic.denied && <p className="small muted">Microphone isn’t available, so please type your question.</p>}
            {mic.listening && <p className="small muted">Speak, then tap the microphone again. You can correct the words before asking.</p>}
            <div className="prompts" aria-label="Suggested questions">
              {(p.settings.starterPrompts ?? []).map((s) => (
                <button key={s.label} className="prompt" onClick={() => (s.action === 'ideas_wet' ? rainyDay(s.question) : ask(s.question))}>{s.label}</button>
              ))}
              {home.guide.length > 0 && <button className="prompt quiet" onClick={() => setView({ name: 'guide' })}>Browse the house guide</button>}
            </div>

            {thread.length > 0 && mode === 'phone' && <HostThread thread={thread} />}

            <div className="turns" aria-live="polite">
              {turns.slice().reverse().map((t) => (
                <TurnView key={t.id} turn={t} mode={mode} speak={speakOut} onAskHost={() => askHost(t.id)} onOpenIdea={(idea) => setView({ name: 'idea', idea })} />
              ))}
            </div>

            {mode === 'tablet' && props.stayLink && (
              <div className="takeaway qr-card">
                <QR value={props.stayLink} label="QR code to open this guide on your phone" />
                <div>
                  <h3>Take this guide with you</h3>
                  <p className="small muted">Scan with your phone camera to ask questions, save ideas and get your host’s replies privately during your stay. No app or account needed.</p>
                </div>
              </div>
            )}
          </section>

          <section className="page day-page" aria-labelledby="day-h">
            <h2 id="day-h">A day that feels like yours.</h2>
            <p className="standfirst">Choose any or none. Your host’s ideas change as you go.</p>
            <ChoiceGroup label="I’m in the mood for" options={MOODS} value={prefs.mood} onChange={(mood) => setPrefs({ ...prefs, mood })} />
            <ChoiceGroup label="Getting around by" options={TRANSPORT} value={prefs.transport} onChange={(transport) => setPrefs({ ...prefs, transport })} />
            <ChoiceGroup label="Today’s pace" options={PACE} value={prefs.pace} onChange={(pace) => setPrefs({ ...prefs, pace })} />
            {ideas ? <IdeaList data={ideas} onOpen={(idea) => setView({ name: 'idea', idea })} /> : <p className="muted small">{offline ? 'Local ideas need a connection.' : 'Loading ideas…'}</p>}
          </section>
        </div>
      )}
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

function TurnView({ turn, mode, speak, onAskHost, onOpenIdea }: { turn: Turn; mode: 'tablet' | 'phone'; speak: ReturnType<typeof useSpeechOutput>; onAskHost: () => void; onOpenIdea: (i: Idea) => void }) {
  const a = turn.answer;
  const spoken = a ? [a.text, ...a.steps.map((s, i) => `Step ${i + 1}. ${s}`)].join(' ') : '';
  return (
    <article className="sheet answer">
      <div className="qline">“{turn.question}”</div>
      {turn.loading && <p className="muted">Looking that up…</p>}
      {a?.urgent && (
        <div className="banner danger" role="alert" style={{ marginBottom: '0.8em' }}>
          <strong>If this is urgent:</strong> {turn.contacts?.emergency ?? 'For fire, medical or police emergencies dial 999.'}{' '}
          {turn.contacts?.urgentText} {turn.contacts?.phone && <a href={`tel:${turn.contacts.phone.replace(/\s/g, '')}`}>{turn.contacts.phone}</a>}
        </div>
      )}
      {turn.ideas && (
        <>
          <p className="lead">Here are your host’s ideas for a rainy day.</p>
          <IdeaList data={turn.ideas} onOpen={onOpenIdea} />
        </>
      )}
      {a && (
        <>
          {a.text && <p className="lead">{a.text}</p>}
          {a.steps.length > 0 && <ol>{a.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          {a.kind === 'partial' && a.mode !== 'model' && <p className="muted small">That’s the closest thing in the house guide. If it doesn’t cover your question, I can ask your host.</p>}
          {a.sources.length > 0 && <div className="source">{a.sources.map((s) => s.label).join(' · ')}{a.mode === 'offline' ? ' · offline' : ''}</div>}
          <div className="row" style={{ marginTop: '0.8em' }}>
            {a.kind !== 'unknown' && 'speechSynthesis' in window && (
              speak.speaking ? <button className="btn small" onClick={speak.stop}>■ Stop</button> : <button className="btn small" onClick={() => speak.say(spoken)}>▶ Read aloud</button>
            )}
            {!turn.host && (a.offerHost || a.kind !== 'answered') && <button className="btn small primary" onClick={onAskHost}>Ask my host</button>}
            {!turn.host && !(a.offerHost || a.kind !== 'answered') && <button className="btn small ghost" onClick={onAskHost}>Not quite? Ask my host</button>}
          </div>
        </>
      )}
      {turn.host?.state === 'sending' && <p className="muted small" style={{ marginTop: '0.6em' }}>Sending to your host…</p>}
      {turn.host?.state === 'failed' && (
        <div className="banner danger row" style={{ marginTop: '0.6em' }}>
          <span>Not sent yet. {turn.host.error}</span>
          <button className="btn small" onClick={onAskHost}>Try again</button>
        </div>
      )}
      {turn.host?.state === 'sent' && (
        <div className="banner ok" style={{ marginTop: '0.6em' }}>
          <strong>Sent.</strong> Your host has your question.{' '}
          {mode === 'phone' ? 'Their reply will appear on this page.' : 'Scan the code to see their reply privately on your phone.'}
          {mode === 'tablet' && turn.host.claimUrl && (
            <div className="qr-card" style={{ marginTop: '0.8em' }}>
              <QR value={turn.host.claimUrl} label="QR code to follow your host's reply on your phone" />
              <span className="small">This link works once. It keeps your host’s reply private to you.</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function HostThread({ thread }: { thread: HostThreadItem[] }) {
  return (
    <div className="sheet host-thread">
      <h3>Messages with your host</h3>
      <div className="list" style={{ marginTop: '0.6em' }}>
        {thread.slice().reverse().map((t) => (
          <div key={t.id}>
            <div className="small muted">You asked: “{t.question}”</div>
            {t.replies.length ? t.replies.map((r) => <p key={r.id} style={{ whiteSpace: 'pre-wrap', marginTop: '0.3em' }}><strong>Host:</strong> {r.body}</p>) : <p className="small"><span className="pill pending">Waiting for a reply</span></p>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChoiceGroup<T extends string>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="choice-group" role="group" aria-label={label}>
      <span className="choice-label">{label}</span>
      <div className="chips">
        {options.map(([v, text]) => (
          <button key={v} className="chip" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

function WeatherLine({ w }: { w: IdeasResponse['weather'] }) {
  const time = new Date(w.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="weather">
      <span className="weather-mark" aria-hidden>{w.status === 'unavailable' ? '○' : w.wet ? '☂' : '☀'}</span>
      <span>{w.summary}{w.status !== 'unavailable' && <> · {w.source}, {time}</>}</span>
    </div>
  );
}

function IdeaList({ data, onOpen }: { data: IdeasResponse; onOpen: (i: RankedIdea) => void }) {
  return (
    <div>
      <WeatherLine w={data.weather} />
      {data.ideas.length === 0 && <div className="banner" style={{ marginTop: '0.8em' }}>{data.emptyMessage}</div>}
      <div className="ideas">
        {data.ideas.map((i) => (
          <button key={i.id} className="idea" onClick={() => onOpen(i)}>
            <div className="photo" style={i.photoUrl ? { backgroundImage: `url(${i.photoUrl})` } : undefined} aria-hidden />
            <div>
              <div className="place">{i.place}{i.isDemo && <span className="demo-tag">Sample</span>}</div>
              <h3>{i.title}</h3>
              <div className="why">{i.why}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function IdeaDetail({ idea, onSave }: { idea: Idea | RankedIdea; onSave: (i: Idea) => void }) {
  return (
    <article className="stack idea-detail" style={{ maxWidth: 760 }}>
      <div className="detail-photo" style={idea.photoUrl ? { backgroundImage: `url(${idea.photoUrl})` } : undefined} aria-hidden />
      <div className="place">{idea.place}{idea.isDemo && <span className="demo-tag">Sample idea, to be rewritten by your host</span>}</div>
      <h1>{idea.title}</h1>
      {'why' in idea && <p className="why">{idea.why}</p>}
      <p style={{ whiteSpace: 'pre-wrap' }}>{idea.description}</p>
      {idea.accessNote && <p className="muted"><strong>Getting there:</strong> {idea.accessNote}</p>}
      <p className="small muted">Opening hours, availability and road conditions can change. Please check before you set out.</p>
      <div className="row">
        <button className="btn primary" onClick={() => onSave(idea)} aria-pressed={idea.saved}>{idea.saved ? '✓ Saved for this stay' : 'Save for this stay'}</button>
        {idea.directionsUrl && <a className="btn" href={idea.directionsUrl} target="_blank" rel="noreferrer">Directions</a>}
        {idea.officialUrl && <a className="btn" href={idea.officialUrl} target="_blank" rel="noreferrer">Official information</a>}
      </div>
    </article>
  );
}

function GuideBrowser({ guide }: { guide: GuideEntryPublic[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1>House guide</h1>
      {guide.map((g) => {
        const { intro, steps } = extractSteps(g.body);
        return (
          <div key={g.id} className="card">
            <button className="btn ghost" style={{ padding: 0, fontSize: '1.1rem' }} aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>{g.title}</button>
            {open === g.id && (
              <div className="answer">
                {steps.length ? <><p>{intro}</p><ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol></> : <p style={{ whiteSpace: 'pre-wrap' }}>{g.body}</p>}
                <div className="source">{g.sourceLabel}</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PhotoFrame({ property, idea, onExplore, onAsk }: { property: GuestProperty; idea: RankedIdea | null; onExplore: (i: RankedIdea | null) => void; onAsk: () => void }) {
  const photos = [...(property.branding.idlePhotos ?? []), property.branding.heroPhoto].filter(Boolean) as string[];
  const [photo] = useState(() => (idea?.photoUrl && Math.random() < 0.5 ? idea.photoUrl : photos[Math.floor(Math.random() * photos.length)]));
  return (
    <div className={`frame ${photo ? '' : 'placeholder'}`} style={photo ? { backgroundImage: `url(${photo})` } : undefined} onClick={() => onExplore(idea)} role="button" tabIndex={0} aria-label="Tap to explore" onKeyDown={(e) => e.key === 'Enter' && onExplore(idea)}>
      <div className="frame-inner">
        <div className="frame-kicker">{idea ? `An idea for today from ${property.branding.wordmark || property.name}` : property.branding.wordmark || property.name}</div>
        <h2>{idea ? idea.title : property.branding.welcome || 'Make yourself at home.'}</h2>
        {idea && <p style={{ maxWidth: 640, opacity: 0.9 }}>{idea.why}</p>}
        <div className="row" style={{ marginTop: '1.2em' }}>
          <button className="btn primary" onClick={(e) => { e.stopPropagation(); onExplore(idea); }}>Tap to explore</button>
          <button className="btn" onClick={(e) => { e.stopPropagation(); onAsk(); }}>Ask the house</button>
        </div>
      </div>
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

