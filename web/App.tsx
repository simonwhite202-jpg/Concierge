import { useEffect, useState } from 'react';
import { api, ApiError, store } from './api';
import { GuestApp } from './guest/GuestApp';
import { OwnerApp } from './owner/OwnerApp';

export function App() {
  const path = location.pathname;
  if (path.startsWith('/owner')) return <OwnerApp />;
  if (path === '/pair') return <Pair />;
  if (path === '/t') return <TabletEntry />;
  const s = path.match(/^\/s\/([\w-]+)/);
  if (s) return <PhoneEntry stayToken={s[1]} />;
  const c = path.match(/^\/c\/([\w-]+)/);
  if (c) return <PhoneEntry claimToken={c[1]} />;
  if (path === '/g') return <PhoneEntry />;
  return <Landing />;
}

function Landing() {
  useEffect(() => {
    if (store.get('deviceToken')) location.replace('/t');
  }, []);
  return (
    <div className="center-page">
      <div className="card stack">
        <h1>House Concierge</h1>
        <p className="muted">Guests: please scan the QR code on the house tablet, or use the link your host sent you.</p>
        <div className="row">
          <a className="btn primary" href="/owner">Owner sign in</a>
          <a className="btn" href="/pair">Set up this tablet</a>
        </div>
      </div>
    </div>
  );
}

function Pair() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ deviceToken: string }>('POST', '/api/pair', { code });
      store.set('deviceToken', r.deviceToken);
      store.set('tabletGuestToken', null);
      location.replace('/t');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="center-page">
      <form className="card stack" onSubmit={submit}>
        <h2>Set up this tablet</h2>
        <p className="muted">In the owner app, open <b>House → Devices</b> and tap <b>Pair a tablet</b>. Enter the 6-character code here. It lasts 10 minutes.</p>
        <label className="field">
          <span>Pairing code</span>
          <input type="text" autoFocus autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} className="code" />
        </label>
        {error && <div className="banner danger" role="alert">{error}</div>}
        <button className="btn primary" disabled={busy || code.length < 6}>{busy ? 'Pairing…' : 'Pair tablet'}</button>
      </form>
    </div>
  );
}

function Expired({ text }: { text: string }) {
  return (
    <div className="center-page">
      <div className="card stack">
        <h2>Link no longer active</h2>
        <p className="muted">{text}</p>
      </div>
    </div>
  );
}

function TabletEntry() {
  const deviceToken = store.get('deviceToken');
  const [guestToken, setGuestToken] = useState<string | null>(store.get('tabletGuestToken'));
  const [device, setDevice] = useState<{ stayLink: string | null; propertyId: string } | null>(null);
  const [unpaired, setUnpaired] = useState(!deviceToken);

  const refreshDevice = async () => {
    try {
      const d = await api('GET', '/api/device', undefined, { 'x-device-token': deviceToken! });
      setDevice(d);
      if (store.get('tabletProperty') && store.get('tabletProperty') !== d.propertyId) newSession(); // reassigned
      store.set('tabletProperty', d.propertyId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        store.set('deviceToken', null);
        store.set('tabletGuestToken', null);
        setUnpaired(true);
      }
    }
  };
  const newSession = async () => {
    try {
      const r = await api('POST', '/api/guest/session', {}, { 'x-device-token': deviceToken! });
      store.set('tabletGuestToken', r.guestToken);
      setGuestToken(r.guestToken);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUnpaired(true);
    }
  };

  useEffect(() => {
    if (!deviceToken) return;
    refreshDevice();
    if (!guestToken) newSession();
    const t = setInterval(refreshDevice, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  if (unpaired) {
    return (
      <div className="center-page">
        <div className="card stack">
          <h2>This tablet isn’t paired</h2>
          <p className="muted">Ask the owner for a pairing code.</p>
          <a className="btn primary" href="/pair">Enter pairing code</a>
        </div>
      </div>
    );
  }
  if (!guestToken) return <div className="center-page muted">Loading…</div>;
  return (
    <GuestApp
      mode="tablet"
      token={guestToken}
      stayLink={device?.stayLink ?? null}
      onExpired={newSession}
      onReset={async () => {
        await api('POST', '/api/guest/end', {}, { 'x-guest-token': guestToken }).catch(() => {});
        await newSession();
        refreshDevice();
      }}
    />
  );
}

function PhoneEntry({ stayToken, claimToken }: { stayToken?: string; claimToken?: string }) {
  const [token, setToken] = useState<string | null>(stayToken ? store.get(`stay:${stayToken}`) : claimToken ? null : store.get('phone:current'));
  const [expired, setExpired] = useState('');

  const start = async () => {
    try {
      if (claimToken) {
        const r = await api('POST', '/api/guest/claim', { claimToken });
        store.set('phone:current', r.guestToken);
        history.replaceState(null, '', '/g');
        setToken(r.guestToken);
      } else if (stayToken) {
        const r = await api('POST', '/api/guest/session', { stayToken });
        store.set(`stay:${stayToken}`, r.guestToken);
        store.set('phone:current', r.guestToken);
        setToken(r.guestToken);
      } else {
        setExpired('Please scan the QR code on the house tablet again.');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setExpired(e.message + '. If you are still staying, scan the QR code on the house tablet.');
      else setExpired('We could not open the guide. Check your connection and try again.');
    }
  };

  useEffect(() => {
    if (token) store.set('phone:current', token);
    else start();
  }, []);

  if (expired) return <Expired text={expired} />;
  if (!token) return <div className="center-page muted">Opening your guide…</div>;
  return (
    <GuestApp
      key={token}
      mode="phone"
      token={token}
      stayLink={null}
      onExpired={() => {
        if (stayToken) store.set(`stay:${stayToken}`, null);
        store.set('phone:current', null);
        setExpired('This guest link has expired. If you are still staying, scan the QR code on the house tablet.');
      }}
      onReset={async () => {}}
    />
  );
}
