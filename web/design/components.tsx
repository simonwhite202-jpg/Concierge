// Shared guest components. Presentation only: no data fetching, no AI or database logic.
import {
  ArrowLeft, ArrowRight, BookOpen, Car, Cloud, CloudOff, CloudRain, CloudSun, Compass, Footprints, House, Landmark, MapPin,
  MessageCircle, Mic, Navigation, SendHorizontal, ShieldCheck, Smartphone, Star, Sun, Umbrella, Utensils, Mountain, Trees, Waves, Castle, Sailboat,
  WifiOff, type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { DayPart, Idea, PropertySymbol, Weather } from '../../shared/types';
import { QR } from '../QR';

export const ICON = { size: 24, strokeWidth: 1.6 } as const;

// ---------- accent with a contrast check ----------

function luminance(hex: string) {
  const m = hex.replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((x) => {
    const c = parseInt(x, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A property's accent is used only if white text on it passes WCAG AA (4.5:1). */
export function accentVars(hex?: string): React.CSSProperties {
  const L = hex ? luminance(hex) : null;
  if (L == null || 1.05 / (L + 0.05) < 4.5) return {};
  const darker = '#' + hex!.replace('#', '').match(/../g)!.map((x) => Math.round(parseInt(x, 16) * 0.8).toString(16).padStart(2, '0')).join('');
  return { '--accent': hex, '--accent-hover': darker } as React.CSSProperties;
}

// ---------- header and titles ----------

export function AppHeader({ name, onHome, right }: { name: string; onHome?: () => void; right?: ReactNode }) {
  return (
    <header className="app-header">
      <button className="brand" onClick={onHome} aria-label={`${name}: home`}>
        <House {...ICON} aria-hidden />
        <span className="brand-divider" aria-hidden />
        <span className="brand-name">{name}</span>
      </button>
      <div className="spacer" />
      {right}
    </header>
  );
}

const SYMBOLS: Record<PropertySymbol, LucideIcon> = { house: House, mountain: Mountain, trees: Trees, waves: Waves, castle: Castle, sailboat: Sailboat };

/** Header: property symbol and name on the left; weather (and any discreet actions) on the right. */
export function PropertyHeader({ name, symbol, weather, onHome, onWeather, actions, offline }: {
  name: string; symbol?: PropertySymbol; weather: Weather | null; onHome: () => void; onWeather?: () => void; actions?: ReactNode; offline?: boolean;
}) {
  const Sym = SYMBOLS[symbol ?? 'house'] ?? House;
  const WIcon = weather ? weatherIcon(weather) : CloudSun;
  const temp = weather?.tempNowC ?? (weather?.tempMaxC != null ? Math.round(weather.tempMaxC) : null);
  return (
    <header className="property-header">
      <button className="ph-brand" onClick={onHome} aria-label={`${name}: home`}>
        <Sym size={44} strokeWidth={1.5} aria-hidden />
        <span className="ph-divider" aria-hidden />
        <span className="ph-name">{name}</span>
      </button>
      <div className="spacer" />
      {offline && <span className="offline-pill" role="status"><WifiOff size={16} strokeWidth={2} aria-hidden /> Offline</span>}
      {actions}
      {weather && (
        <button className="ph-weather" onClick={onWeather} disabled={!onWeather} aria-label="Today’s weather in detail">
          <WIcon size={36} strokeWidth={1.5} aria-hidden />
          {weather.status === 'unavailable' ? (
            <span className="ph-summary">Forecast unavailable</span>
          ) : (
            <>
              {temp != null && <span className="ph-temp">{temp}°C</span>}
              <span className="ph-divider small" aria-hidden />
              <span className="ph-summary">{weather.headline ?? weather.condition}{weather.status === 'demo' && <span className="demo-label"> (sample)</span>}</span>
            </>
          )}
        </button>
      )}
    </header>
  );
}

export function PageTitle({ title, intro, centered, onBack }: { title: string; intro?: string; centered?: boolean; onBack?: () => void }) {
  return (
    <div className={`page-title ${centered ? 'centered' : ''}`}>
      {onBack && (
        <button className="btn ghost back" onClick={onBack}>
          <ArrowLeft size={20} strokeWidth={1.8} aria-hidden /> Back
        </button>
      )}
      <h1>{title}</h1>
      {intro && <p>{intro}</p>}
    </div>
  );
}

// ---------- buttons ----------

export function PrimaryButton({ children, onClick, arrow, disabled, wide }: { children: ReactNode; onClick?: () => void; arrow?: boolean; disabled?: boolean; wide?: boolean }) {
  return (
    <button className={`btn primary large ${wide ? 'wide' : ''}`} onClick={onClick} disabled={disabled}>
      <span>{children}</span>
      {arrow && <ArrowRight size={22} strokeWidth={1.8} aria-hidden />}
    </button>
  );
}

export function SecondaryButton({ children, onClick, icon: Icon, href }: { children: ReactNode; onClick?: () => void; icon?: LucideIcon; href?: string }) {
  const inner = (
    <>
      {Icon && <Icon size={20} strokeWidth={1.7} aria-hidden />}
      <span>{children}</span>
    </>
  );
  return href ? (
    <a className="btn" href={href} target="_blank" rel="noreferrer">{inner}</a>
  ) : (
    <button className="btn" onClick={onClick}>{inner}</button>
  );
}

export function MicButton({ live, onClick, plain }: { live: boolean; onClick: () => void; plain?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${live ? 'live' : ''} ${plain ? 'plain' : ''}`} onClick={onClick} aria-pressed={live} aria-label={live ? 'Stop recording' : 'Speak your question'}>
      <Mic {...ICON} aria-hidden />
    </button>
  );
}

// ---------- tiles and lists ----------

export function CategoryTile({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button className="tile" onClick={onClick}>
      <Icon size={30} strokeWidth={1.5} aria-hidden />
      <span>{label}</span>
    </button>
  );
}

export function ListLink({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button className="list-link" onClick={onClick}>
      <Icon {...ICON} aria-hidden />
      <span className="divider" aria-hidden />
      <span className="label">{label}</span>
      <ArrowRight size={20} strokeWidth={1.6} aria-hidden />
    </button>
  );
}

export function FilterChip({ icon: Icon, label, active, onClick }: { icon?: LucideIcon; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className="chip" aria-pressed={active} onClick={onClick}>
      {Icon && <Icon size={20} strokeWidth={1.6} aria-hidden />}
      {label}
    </button>
  );
}

// ---------- weather ----------

export function weatherIcon(w: { wet: boolean | null; condition?: string; status?: string }): LucideIcon {
  if (w.status === 'unavailable') return CloudOff;
  if (w.wet) return CloudRain;
  if (/clear|sun|bright/i.test(w.condition ?? '')) return Sun;
  if (/cloud|overcast|fog/i.test(w.condition ?? '')) return Cloud;
  return CloudSun;
}

export function WeatherSummary({ weather }: { weather: Weather | null }) {
  if (!weather) return null;
  const Icon = weatherIcon(weather);
  if (weather.status === 'unavailable') {
    return <div className="weather-summary"><Icon {...ICON} aria-hidden /> Forecast unavailable</div>;
  }
  return (
    <div className="weather-summary" title={`${weather.source}, ${new Date(weather.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}>
      <Icon size={28} strokeWidth={1.5} aria-hidden />
      <span>
        {weather.tempMaxC != null && <>{Math.round(weather.tempMaxC)}°C</>}
        <span className="long"> · {weather.headline ?? weather.condition}</span>
        {weather.status === 'demo' && <span className="demo-label"> (sample)</span>}
      </span>
    </div>
  );
}

const partIcon = (p: DayPart) => (p.wet ? CloudRain : /clear|sun|bright/i.test(p.condition) ? Sun : CloudSun);

export function WeatherTimeline({ weather, bestFit }: { weather: Weather; bestFit?: string }) {
  const parts = (weather.parts ?? []).filter((p) => p.label !== 'Midday');
  return (
    <div className="timeline">
      {parts.map((p) => {
        const Icon = partIcon(p);
        return (
          <div className="tl-row" key={p.label}>
            <Icon size={30} strokeWidth={1.5} aria-hidden />
            <span>{p.label}: {p.wet ? 'wet' : p.condition.toLowerCase()}{p.tempC != null ? `, ${p.tempC}°C` : ''}</span>
          </div>
        );
      })}
      {!parts.length && <div className="tl-row"><CloudOff size={30} strokeWidth={1.5} aria-hidden /><span>{weather.status === 'unavailable' ? 'Forecast unavailable' : weather.summary}</span></div>}
      {bestFit && (
        <div className="tl-row best">
          <MapPin size={30} strokeWidth={1.5} aria-hidden />
          <strong>Best fit: {bestFit}</strong>
        </div>
      )}
    </div>
  );
}

// ---------- recommendations ----------

export function ideaIcon(i: Pick<Idea, 'moods' | 'weather'>): LucideIcon {
  if (i.moods.includes('food')) return Utensils;
  if (i.moods.includes('outdoors')) return Footprints;
  if (i.moods.includes('stories')) return Landmark;
  if (i.weather === 'sheltered') return Umbrella;
  return Compass;
}

export function ideaFacts(i: Idea): { icon: LucideIcon; text: string }[] {
  const f: { icon: LucideIcon; text: string }[] = [];
  f.push(i.transport.includes('on_foot') ? { icon: Footprints, text: 'Walk from the house' } : { icon: Car, text: 'By car' });
  f.push(i.weather === 'sheltered' ? { icon: Umbrella, text: 'Good in the rain' } : i.weather === 'dry' ? { icon: Sun, text: 'Best when dry' } : { icon: CloudSun, text: 'Any weather' });
  if (!i.isDemo) f.push({ icon: Star, text: 'Owner recommended' });
  return f;
}

export function HostBadge({ demo }: { demo: boolean }) {
  return demo ? null : <span className="badge"><Star size={16} strokeWidth={1.7} aria-hidden /> Owner favourite</span>;
}

export function RecommendationCard({ idea, onOpen }: { idea: Idea & { why?: string }; onOpen: () => void }) {
  const Icon = ideaIcon(idea);
  const meta = [idea.place, idea.transport.includes('on_foot') ? 'Walk from the house' : 'By car', idea.weather === 'sheltered' ? 'Good in the rain' : idea.weather === 'dry' ? 'Best when dry' : 'Any weather'].filter(Boolean);
  return (
    <button className="rec" onClick={onOpen}>
      <span className="rec-icon"><Icon size={34} strokeWidth={1.4} aria-hidden /></span>
      <span className="divider" aria-hidden />
      <span className="rec-body">
        <span className="rec-title"><h3>{idea.title}</h3><HostBadge demo={idea.isDemo} /></span>
        <span className="rec-meta">{meta.join(' · ')}</span>
      </span>
      <ArrowRight className="go" size={24} strokeWidth={1.6} aria-hidden />
    </button>
  );
}

export function SourceIndicator({ label, host }: { label: string; host?: boolean }) {
  return (
    <div className="indicator verified">
      <ShieldCheck size={18} strokeWidth={1.8} aria-hidden />
      <span>{host ? 'From your host' : 'Verified by your host'} · {label}</span>
    </div>
  );
}

// ---------- states ----------

export function LoadingState({ text = 'Looking that up' }: { text?: string }) {
  return (
    <div className="loading" role="status">
      <i /><i /><i /> <span>{text}</span>
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p className="support">{body}</p>
      {action}
    </div>
  );
}

// ---------- chat ----------

export function GuestMessage({ children }: { children: ReactNode }) {
  return <div className="msg-guest">{children}</div>;
}

export function ChatComposer({ value, onChange, onSubmit, mic, placeholder = 'Ask me anything…', inputRef }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void;
  mic?: { supported: boolean; denied: boolean; listening: boolean; start: () => void; stop: () => void };
  placeholder?: string; inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <div className="composer-wrap">
      {mic?.listening && <div className="listening-note" role="status"><i /> Recording. Tap the microphone again to stop, then check the words.</div>}
      {mic?.denied && <div className="listening-note">Microphone isn’t available here, so please type.</div>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
        <label className="sr-only" htmlFor="composer-input">Your question</label>
        <input id="composer-input" ref={inputRef} type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={mic?.listening ? 'Listening…' : placeholder} autoComplete="off" enterKeyHint="send" />
        <span className="composer-divider" aria-hidden />
        {mic?.supported && !mic.denied && <MicButton live={mic.listening} onClick={mic.listening ? mic.stop : mic.start} />}
        <button className="send" disabled={!value.trim()} aria-label="Send">
          <SendHorizontal size={22} strokeWidth={1.8} aria-hidden />
        </button>
      </form>
    </div>
  );
}

// ---------- navigation ----------

export type NavKey = 'home' | 'ask' | 'explore' | 'house';
export function BottomNavigation({ current, onGo }: { current: NavKey | null; onGo: (k: NavKey) => void }) {
  const items: [NavKey, string, LucideIcon][] = [['home', 'Home', House], ['ask', 'Ask', MessageCircle], ['explore', 'Explore', Compass], ['house', 'House', BookOpen]];
  return (
    <nav className="bottom-nav" aria-label="Main">
      {items.map(([k, label, Icon]) => (
        <button key={k} aria-current={current === k ? 'page' : undefined} onClick={() => onGo(k)}>
          <Icon size={28} strokeWidth={current === k ? 2 : 1.75} aria-hidden />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

// ---------- QR ----------

export function QRPanel({ link, code }: { link: string; code: string | null }) {
  return (
    <div className="qr-panel">
      <div className="qr"><QR value={link} label="QR code to open your concierge on your phone" /></div>
      <div>
        <ol>
          <li>Scan with your phone’s camera.</li>
          <li>Open your house concierge in the browser.</li>
          <li>Take it with you for the day.</li>
        </ol>
        {code && (
          <div className="code-panel">
            <span className="support">No camera? Go to <strong>{location.host}</strong> and enter</span>
            <strong className="code-value">{code}</strong>
          </div>
        )}
        <p className="support"><Smartphone size={18} strokeWidth={1.7} style={{ verticalAlign: '-3px' }} aria-hidden /> Works on iPhone and Android. No app or account needed.</p>
      </div>
    </div>
  );
}

export { Navigation };
