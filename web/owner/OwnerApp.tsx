import { useCallback, useEffect, useState } from 'react';
import type { Answer } from '../../shared/types';
import { api, ApiError, newKey, store } from '../api';
import { QR } from '../QR';

type Tab = 'inbox' | 'guide' | 'ideas' | 'house';

interface Me {
  owner: { id: string; name: string; email: string; whatsapp_number: string | null };
  properties: { id: string; name: string; area: string; pending: number }[];
  whatsapp: { serverConfigured: boolean };
  modelMode: string;
}

export function OwnerApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [pid, setPid] = useState<string | null>(store.get('owner:property'));
  const hashTab = location.hash.match(/^#(inbox|guide|ideas|house)/)?.[1] as Tab | undefined;
  const [tab, setTab] = useState<Tab>(hashTab ?? 'inbox');
  const [focusEntry] = useState(location.hash.match(/^#guide\/([0-9a-f-]{36})/)?.[1] ?? null);

  const loadMe = useCallback(async () => {
    try {
      const m = await api<Me>('GET', '/api/owner/me');
      setMe(m);
      setNeedLogin(false);
      if (!pid || !m.properties.some((p) => p.id === pid)) setPid(m.properties[0]?.id ?? null);
      // Inbox opens first when questions are waiting.
      if (!hashTab && m.properties.some((p) => p.pending > 0)) setTab('inbox');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setNeedLogin(true);
    }
  }, [pid]);

  useEffect(() => { loadMe(); }, []);
  useEffect(() => { if (pid) store.set('owner:property', pid); }, [pid]);
  // In-app notification: refresh the waiting count every 30s.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && loadMe(), 30_000);
    return () => clearInterval(t);
  }, [loadMe]);
  const pending = me?.properties.reduce((a, p) => a + p.pending, 0) ?? 0;
  useEffect(() => { document.title = pending ? `(${pending}) Concierge owner` : 'Concierge owner'; }, [pending]);

  if (needLogin) return <Login onDone={loadMe} />;
  if (!me) return <div className="center-page muted">Loading…</div>;
  const property = me.properties.find((p) => p.id === pid);

  return (
    <div className="owner">
      <div className="owner-top">
        <div className="monogram" style={{ width: 40, height: 40, fontSize: '0.9rem' }} aria-hidden>{me.owner.name.slice(0, 1)}</div>
        <label className="sr-only" htmlFor="prop">Property</label>
        <select id="prop" value={pid ?? ''} onChange={(e) => setPid(e.target.value)}>
          {me.properties.map((p) => <option key={p.id} value={p.id}>{p.name}{p.pending ? ` (${p.pending})` : ''}</option>)}
        </select>
        <div className="spacer" />
        <button className="btn small ghost" onClick={async () => { await api('POST', '/api/owner/logout'); location.reload(); }}>Sign out</button>
      </div>
      <nav className="tabs" aria-label="Sections">
        {(['inbox', 'guide', 'ideas', 'house'] as Tab[]).map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => { setTab(t); history.replaceState(null, '', `#${t}`); }}>
            {{ inbox: 'Inbox', guide: 'House guide', ideas: 'Local ideas', house: 'House & stays' }[t]}
            {t === 'inbox' && property && property.pending > 0 && <span className="badge">{property.pending}</span>}
          </button>
        ))}
      </nav>
      {me.modelMode === 'demo' && <div className="banner small" style={{ marginBottom: '1em' }}>Demo mode: no model key is set, so guests see the matching guide entry word for word. Add a model key on the server for phrased answers and better matching.</div>}
      {!property && <NewProperty onDone={loadMe} />}
      {property && tab === 'inbox' && <Inbox pid={property.id} onChange={loadMe} />}
      {property && tab === 'guide' && <Guide pid={property.id} focus={focusEntry} />}
      {property && tab === 'ideas' && <Ideas pid={property.id} />}
      {property && tab === 'house' && <House pid={property.id} me={me} onChange={loadMe} />}
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="center-page">
      <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setError(''); try { await api('POST', '/api/owner/login', { email, password }); onDone(); } catch (err) { setError((err as Error).message); } }}>
        <h2>Owner sign in</h2>
        <label className="field"><span>Email</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="field"><span>Password</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <div className="banner danger" role="alert">{error}</div>}
        <button className="btn primary">Sign in</button>
      </form>
    </div>
  );
}

function useLoad<T>(url: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setData(await api<T>('GET', url)); setError(''); } catch (e) { setError((e as Error).message); }
  }, [url]);
  useEffect(() => { reload(); }, [url, ...deps]);
  return { data, error, reload, setData };
}

const when = (s: string) => new Date(s).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------------- Inbox ----------------

function Inbox({ pid, onChange }: { pid: string; onChange: () => void }) {
  const { data, reload } = useLoad<{ questions: any[] }>(`/api/owner/properties/${pid}/inbox`);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { const t = setInterval(reload, 30_000); return () => clearInterval(t); }, [reload]);
  if (!data) return <p className="muted">Loading…</p>;
  const q = data.questions.find((x) => x.id === open);
  if (q) return <QuestionView q={q} onBack={() => setOpen(null)} onDone={() => { reload(); onChange(); }} />;
  return (
    <div className="list">
      {data.questions.length === 0 && <div className="card muted">No guest questions yet. When the guide can’t answer something, guests can ask you and it appears here{' '}(and on WhatsApp if you’ve connected it).</div>}
      {data.questions.map((x) => (
        <button key={x.id} className="card" style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => setOpen(x.id)}>
          <div className="row">
            <span className={`pill ${x.status}`}>{x.status === 'pending' ? 'Waiting' : x.status === 'answered' ? 'Answered' : 'Closed'}</span>
            {x.urgent && <span className="pill" style={{ background: '#fbe9e9', color: 'var(--danger)' }}>Urgent</span>}
            <span className="small muted">{when(x.createdAt)} · {x.from}{x.stayLabel ? ` · ${x.stayLabel}` : ''}</span>
          </div>
          <div style={{ marginTop: '0.4em', fontWeight: 600 }}>{x.body}</div>
        </button>
      ))}
    </div>
  );
}

function QuestionView({ q, onBack, onDone }: { q: any; onBack: () => void; onDone: () => void }) {
  const [body, setBody] = useState('');
  const [guide, setGuide] = useState<{ title: string; body: string; publish: boolean } | null>(null);
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const send = async (audience: 'guest' | 'guest_and_guide') => {
    setBusy(true);
    setError('');
    try {
      await api('POST', `/api/owner/questions/${q.id}/reply`, { body, audience, idempotencyKey: key, guide: audience === 'guest_and_guide' ? guide : undefined });
      setDone(audience === 'guest' ? 'Sent to the guest. The house guide is unchanged.' : guide?.publish ? 'Sent to the guest and published to the house guide.' : 'Sent to the guest. The guide entry is saved as a draft.');
      onDone();
    } catch (e) {
      setError(`${(e as Error).message} Your reply is kept here; try again.`);
    }
    setBusy(false);
  };
  const prepareGuide = async () => {
    setBusy(true);
    try {
      const g = await api<{ title: string; body: string }>('POST', `/api/owner/questions/${q.id}/suggest-guide`, { body });
      setGuide({ title: g.title, body: g.body || body, publish: true });
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <div className="stack">
      <button className="btn small" onClick={onBack}>← Inbox</button>
      <div className="card">
        <div className="small muted">{when(q.createdAt)} · {q.from}{q.stayLabel ? ` · ${q.stayLabel}` : ''} · #{q.refCode}</div>
        <h2 style={{ marginTop: '0.3em' }}>“{q.body}”</h2>
        {q.replies.map((r: any) => (
          <div key={r.id} style={{ marginTop: '0.8em' }}>
            <div className="small muted">You replied {when(r.created_at)} via {r.channel === 'whatsapp' ? 'WhatsApp' : 'the app'}{r.guide_entry_id ? ' · saved to the guide' : ''}</div>
            <p className="entry-body">{r.body}</p>
          </div>
        ))}
      </div>
      {done ? (
        <div className="banner ok">{done}</div>
      ) : (
        <div className="card stack">
          <label className="field"><span>Your reply to this guest</span><textarea value={body} onChange={(e) => { setBody(e.target.value); setGuide(null); }} placeholder="Write your answer…" /></label>
          {guide && (
            <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: '1em' }}>
              <p className="small muted">This is the reusable version for future guests. Personal details have been taken out; check it reads well for anyone staying.</p>
              <label className="field"><span>Guide question</span><input type="text" value={guide.title} onChange={(e) => setGuide({ ...guide, title: e.target.value })} /></label>
              <label className="field"><span>Guide answer</span><textarea value={guide.body} onChange={(e) => setGuide({ ...guide, body: e.target.value })} /></label>
              <label className="row small"><input type="checkbox" checked={guide.publish} onChange={(e) => setGuide({ ...guide, publish: e.target.checked })} /> Publish now (otherwise save as a draft)</label>
            </div>
          )}
          {error && <div className="banner danger">{error}</div>}
          <div className="row">
            <button className={`btn ${guide ? '' : 'primary'}`} disabled={busy || !body.trim()} onClick={() => send('guest')}>Reply to this guest only</button>
            {guide ? (
              <button className="btn primary" disabled={busy || !guide.body.trim()} onClick={() => send('guest_and_guide')}>Send and save to guide</button>
            ) : (
              <button className="btn" disabled={busy || !body.trim()} onClick={prepareGuide}>Reply and save to house guide…</button>
            )}
            <div className="spacer" />
            {q.status === 'pending' && <button className="btn small ghost" onClick={async () => { await api('POST', `/api/owner/questions/${q.id}/close`); onDone(); onBack(); }}>Close without reply</button>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Guide ----------------

function Guide({ pid, focus }: { pid: string; focus: string | null }) {
  const { data, reload } = useLoad<{ entries: any[]; imports: any[] }>(`/api/owner/properties/${pid}/guide`);
  const [editing, setEditing] = useState<string | 'new' | null>(focus);
  const [mode, setMode] = useState<'list' | 'import' | 'test'>('list');
  if (!data) return <p className="muted">Loading…</p>;
  const entry = data.entries.find((e) => e.id === editing);
  if (editing === 'new' || entry) return <EntryEditor pid={pid} entry={entry} onClose={() => { setEditing(null); history.replaceState(null, '', '#guide'); reload(); }} />;
  const drafts = data.entries.filter((e) => e.status === 'draft');
  return (
    <div className="stack">
      <div className="row">
        <button className="btn primary" onClick={() => setEditing('new')}>Write a Q&amp;A</button>
        <button className="btn" onClick={() => setMode(mode === 'import' ? 'list' : 'import')}>Add from web page or text</button>
        <button className="btn" onClick={() => setMode(mode === 'test' ? 'list' : 'test')}>Test a question</button>
      </div>
      {mode === 'import' && <Importer pid={pid} onDone={() => { setMode('list'); reload(); }} />}
      {mode === 'test' && <TestAsk pid={pid} />}
      {drafts.length > 0 && <div className="banner">{drafts.length} draft{drafts.length > 1 ? 's' : ''} to review. Guests only ever see published entries.</div>}
      <div className="list">
        {data.entries.map((e) => (
          <button key={e.id} className="card" style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => setEditing(e.id)}>
            <div className="row">
              <span className={`pill ${e.status}`}>{e.status === 'draft' ? 'Draft' : e.status === 'published' ? 'Published' : 'Archived'}</span>
              {e.visibility === 'owner_only' && <span className="pill">Owner only</span>}
              <span className="small muted">{e.source_ref ?? (e.origin === 'host_reply' ? 'From a guest question' : '')}</span>
            </div>
            <div style={{ fontWeight: 600, marginTop: '0.3em' }}>{e.title}</div>
            <div className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.body}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function EntryEditor({ pid, entry, onClose }: { pid: string; entry?: any; onClose: () => void }) {
  const [title, setTitle] = useState(entry?.title ?? '');
  const [body, setBody] = useState(entry?.body ?? '');
  const [visibility, setVisibility] = useState(entry?.visibility ?? 'guest');
  const [error, setError] = useState('');
  const [versions, setVersions] = useState<any[] | null>(null);
  const save = async (status?: string) => {
    setError('');
    try {
      if (entry) await api('PATCH', `/api/owner/guide/${entry.id}`, { title, body, visibility, ...(status ? { status } : {}) });
      else await api('POST', `/api/owner/properties/${pid}/guide`, { title, body, visibility, status: status ?? 'draft' });
      onClose();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="stack">
      <button className="btn small" onClick={onClose}>← House guide</button>
      <div className="card stack">
        {entry && <div className="row small muted"><span className={`pill ${entry.status}`}>{entry.status}</span> Version {entry.version}{entry.source_ref ? ` · ${entry.source_ref}` : ''}</div>}
        <label className="field"><span>Question or topic</span><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Where do wet boots go?" /></label>
        <label className="field"><span>Answer</span><textarea style={{ minHeight: 200 }} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'Write it as you would tell a guest. For steps, number each line:\n1. …\n2. …'} /></label>
        <label className="field"><span>Who can see it</span>
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            <option value="guest">Guests (used for answers once published)</option>
            <option value="owner_only">Only me (private note, never shown to guests)</option>
          </select>
        </label>
        {error && <div className="banner danger">{error}</div>}
        <div className="row">
          {(!entry || entry.status !== 'published') && <button className="btn primary" disabled={!title.trim() || !body.trim()} onClick={() => save('published')}>Publish</button>}
          {entry?.status === 'published' && <button className="btn primary" disabled={!title.trim() || !body.trim()} onClick={() => save()}>Save changes</button>}
          {(!entry || entry.status === 'draft') && <button className="btn" disabled={!title.trim() || !body.trim()} onClick={() => save('draft')}>Save draft</button>}
          {entry?.status === 'published' && <button className="btn" onClick={() => save('draft')}>Unpublish</button>}
          {entry && entry.status !== 'archived' && <button className="btn danger" onClick={() => save('archived')}>Archive</button>}
          {entry?.status === 'archived' && <button className="btn" onClick={() => save('draft')}>Restore as draft</button>}
          <div className="spacer" />
          {entry && <button className="btn small ghost" onClick={async () => setVersions((await api('GET', `/api/owner/guide/${entry.id}/versions`)).versions)}>History</button>}
        </div>
        {versions && (
          <div className="list small">
            {versions.map((v) => (
              <div key={v.version} className="card">
                <div className="muted">Version {v.version} · {v.status} · {when(v.created_at)}</div>
                <div className="entry-body">{v.title}{'\n'}{v.body}</div>
                <button className="btn small ghost" onClick={() => { setTitle(v.title); setBody(v.body); }}>Use this wording</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Importer({ pid, onDone }: { pid: string; onDone: () => void }) {
  const [tab, setTab] = useState<'url' | 'paste' | 'file'>('url');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [name, setName] = useState('House handbook');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (path: string, payload: any) => {
    setError('');
    setResult(null);
    setBusy(true);
    try { setResult(await api('POST', `/api/owner/properties/${pid}/guide/${path}`, payload)); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const onFile = async (f: File) => {
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      submit('import', { filename: f.name, pdfBase64: btoa(bin) });
    } else submit('import', { filename: f.name, text: await f.text() });
  };
  return (
    <div className="card stack">
      <h3>Add to the house guide</h3>
      <p className="small muted">Bring in answers from a web page, pasted text or a file. Each section or question becomes a draft for you to check and publish. Nothing is shown to guests until you publish it.</p>
      <div className="row" role="tablist">
        {([['url', 'From a web page'], ['paste', 'Paste text'], ['file', 'Upload a file']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`btn small ${tab === k ? 'primary' : ''}`} onClick={() => { setTab(k); setResult(null); setError(''); }}>{label}</button>
        ))}
      </div>
      {tab === 'url' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); submit('import-url', { url }); }}>
          <label className="field">
            <span>Web page address</span>
            <input type="text" inputMode="url" autoCapitalize="none" autoComplete="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/guest-faq" />
          </label>
          <p className="small muted">Works best with your own listing, FAQ or house manual pages. Headings and questions on the page become separate answers. Pages behind a login can’t be read, so paste those instead. Linked PDFs work too.</p>
          <button className="btn primary" disabled={busy || !/\S+\.\S+/.test(url.trim())}>{busy ? 'Reading the page…' : 'Read page and create drafts'}</button>
        </form>
      )}
      {tab === 'paste' && (
        <>
          <label className="field"><span>Where it’s from</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="House handbook" /></label>
          <label className="field">
            <span>Text or questions and answers</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10} placeholder={'Can we bring a dog?\nYes, one well-behaved dog is welcome.\n\nHeating\nThe thermostat is in the hall…'} />
          </label>
          <p className="small muted">Put each question or heading on its own line, with a blank line between answers.</p>
          <button className="btn primary" disabled={busy || !text.trim()} onClick={() => submit('import', { filename: name || 'Pasted text', text })}>{busy ? 'Creating drafts…' : 'Create drafts'}</button>
        </>
      )}
      {tab === 'file' && (
        <label className="field"><span>PDF or text file</span><input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain" disabled={busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></label>
      )}
      {error && <div className="banner danger">{error}</div>}
      {result && (
        <div className="banner ok" style={{ display: 'block' }}>
          Created {result.drafts} draft{result.drafts === 1 ? '' : 's'}
          {result.pageCount > 1 && <> from {result.pageCount} pages</>}.
          {result.unreadablePages?.length > 0 && <> Pages {result.unreadablePages.join(', ')} had no readable text (probably scanned images). Please paste those sections instead.</>}
          {result.titles?.length > 0 && <ul className="small" style={{ margin: '0.5em 0 0', paddingLeft: '1.2em' }}>{result.titles.map((t: string, i: number) => <li key={i}>{t}</li>)}</ul>}
          <div><button className="btn small" style={{ marginTop: '0.6em' }} onClick={onDone}>Review drafts</button></div>
        </div>
      )}
    </div>
  );
}

function TestAsk({ pid }: { pid: string }) {
  const [q, setQ] = useState('');
  const [a, setA] = useState<Answer | null>(null);
  return (
    <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setA((await api('POST', `/api/owner/properties/${pid}/ask-preview`, { question: q })).answer); }}>
      <h3>Ask as a guest would</h3>
      <div className="ask" style={{ margin: 0 }}><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Can I play Spotify through the speakers?" /><button className="btn primary" disabled={!q.trim()}>Ask</button></div>
      {a && (
        <div className="answer">
          <span className="pill">{a.kind}</span>
          <p className="lead">{a.text}</p>
          {a.steps.length > 0 && <ol>{a.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          <div className="source">{a.sources.map((s) => s.label).join(' · ')}</div>
        </div>
      )}
    </form>
  );
}

// ---------------- Ideas ----------------

const emptyIdea = { title: '', place: '', description: '', photoUrl: null as string | null, moods: [] as string[], pace: ['easy'], weather: 'any', transport: ['car'], accessNote: '', latitude: null as number | null, longitude: null as number | null, coordsVerified: false, officialUrl: '', sortOrder: 0, active: true };

function Ideas({ pid }: { pid: string }) {
  const { data, reload } = useLoad<{ ideas: any[] }>(`/api/owner/properties/${pid}/ideas`);
  const [edit, setEdit] = useState<any | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [scenario, setScenario] = useState('wet');
  const [transport, setTransport] = useState('car');
  useEffect(() => { api('GET', `/api/owner/properties/${pid}/ideas/preview?scenario=${scenario}&transport=${transport}`).then(setPreview).catch(() => {}); }, [pid, scenario, transport, data]);
  if (!data) return <p className="muted">Loading…</p>;
  if (edit) return <IdeaEditor pid={pid} idea={edit} onClose={() => { setEdit(null); reload(); }} />;
  return (
    <div className="stack">
      <div className="row"><button className="btn primary" onClick={() => setEdit({ ...emptyIdea, sortOrder: data.ideas.length })}>Add an idea</button></div>
      <div className="list">
        {data.ideas.map((i) => (
          <button key={i.id} className="card idea" onClick={() => setEdit({ ...i, officialUrl: i.officialUrl ?? '' })}>
            <div className="photo" style={i.photoUrl ? { backgroundImage: `url(${i.photoUrl})` } : undefined} />
            <div>
              <div className="row">{!i.active && <span className="pill">Out of circulation</span>}{i.isDemo && <span className="pill draft">Demo text</span>}<span className="small muted">{i.place}</span></div>
              <h3>{i.title}</h3>
              <div className="small muted">{i.weather === 'sheltered' ? 'Good in the rain' : i.weather === 'dry' ? 'Best when dry' : 'Any weather'} · {i.transport.includes('on_foot') ? 'Walkable from the house' : 'Needs a car'} · {i.pace.includes('full_day') ? 'Can fill a day' : 'Easy'}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="card stack">
        <h3>Preview what guests see</h3>
        <div className="row">
          <div className="chips">{['wet', 'dry', 'live'].map((s) => <button key={s} className="chip" aria-pressed={scenario === s} onClick={() => setScenario(s)}>{s === 'live' ? 'Today’s forecast' : s === 'wet' ? 'Wet day (demo)' : 'Dry day (demo)'}</button>)}</div>
          <div className="chips">{['car', 'on_foot'].map((s) => <button key={s} className="chip" aria-pressed={transport === s} onClick={() => setTransport(s)}>{s === 'car' ? 'Car' : 'On foot'}</button>)}</div>
        </div>
        {preview && (
          <>
            <div className="small muted">{preview.weather.summary}</div>
            {preview.ideas.length === 0 && <div className="banner">{preview.emptyMessage}</div>}
            {preview.ideas.map((i: any) => <div key={i.id}><strong>{i.title}</strong><div className="small muted">{i.why}</div></div>)}
          </>
        )}
      </div>
    </div>
  );
}

function toggle(list: string[], v: string) { return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]; }

function IdeaEditor({ pid, idea, onClose }: { pid: string; idea: any; onClose: () => void }) {
  const [f, setF] = useState(idea);
  const [error, setError] = useState('');
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  const save = async () => {
    setError('');
    const body = { ...f, officialUrl: f.officialUrl || null, latitude: f.latitude === '' ? null : f.latitude, longitude: f.longitude === '' ? null : f.longitude };
    for (const k of ['id', 'isDemo', 'directionsUrl', 'saved', 'why']) delete body[k];
    try {
      if (idea.id) await api('PUT', `/api/owner/ideas/${idea.id}`, body);
      else await api('POST', `/api/owner/properties/${pid}/ideas`, body);
      onClose();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="stack">
      <button className="btn small" onClick={onClose}>← Local ideas</button>
      <div className="card stack">
        <label className="field"><span>Title</span><input type="text" value={f.title} onChange={(e) => set('title', e.target.value)} /></label>
        <label className="field"><span>Place or area</span><input type="text" value={f.place} onChange={(e) => set('place', e.target.value)} /></label>
        <label className="field"><span>In your words</span><textarea value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
        <PhotoField pid={pid} value={f.photoUrl} onChange={(v) => set('photoUrl', v)} />
        <div className="field"><span>Mood</span><div className="chips">{[['food', 'Food & slow moments'], ['outdoors', 'Fresh air & scenery'], ['stories', 'Places & stories']].map(([v, l]) => <button type="button" key={v} className="chip" aria-pressed={f.moods.includes(v)} onClick={() => set('moods', toggle(f.moods, v))}>{l}</button>)}</div></div>
        <div className="field"><span>Pace</span><div className="chips">{[['easy', 'Easy'], ['full_day', 'Can fill a day']].map(([v, l]) => <button type="button" key={v} className="chip" aria-pressed={f.pace.includes(v)} onClick={() => set('pace', toggle(f.pace, v))}>{l}</button>)}</div></div>
        <label className="field"><span>Weather</span>
          <select value={f.weather} onChange={(e) => set('weather', e.target.value)}>
            <option value="any">Fine in any weather</option><option value="sheltered">Good in the rain (indoors or sheltered)</option><option value="dry">Best on a dry day</option>
          </select>
        </label>
        <div className="field"><span>Getting there</span><div className="chips">{[['car', 'By car'], ['on_foot', 'Walkable from the house (I’ve checked the route)']].map(([v, l]) => <button type="button" key={v} className="chip" aria-pressed={f.transport.includes(v)} onClick={() => set('transport', toggle(f.transport, v))}>{l}</button>)}</div></div>
        <label className="field"><span>Access note</span><input type="text" value={f.accessNote} onChange={(e) => set('accessNote', e.target.value)} placeholder="e.g. Park in the village; the walk starts at the harbour" /></label>
        <div className="split">
          <label className="field"><span>Latitude</span><input type="number" step="any" value={f.latitude ?? ''} onChange={(e) => set('latitude', e.target.value === '' ? null : Number(e.target.value))} /></label>
          <label className="field"><span>Longitude</span><input type="number" step="any" value={f.longitude ?? ''} onChange={(e) => set('longitude', e.target.value === '' ? null : Number(e.target.value))} /></label>
        </div>
        <label className="row small"><input type="checkbox" checked={f.coordsVerified} onChange={(e) => set('coordsVerified', e.target.checked)} /> I’ve checked these coordinates (shows a Directions button)</label>
        <label className="field"><span>Official website (optional)</span><input type="url" value={f.officialUrl ?? ''} onChange={(e) => set('officialUrl', e.target.value)} /></label>
        <label className="row small"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> In circulation (untick for out-of-season ideas)</label>
        <label className="field"><span>Order (lower shows first when equally good)</span><input type="number" value={f.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value))} /></label>
        {error && <div className="banner danger">{error}</div>}
        <div className="row">
          <button className="btn primary" disabled={!f.title.trim() || !f.pace.length || !f.transport.length} onClick={save}>Save</button>
          {idea.id && <button className="btn danger" onClick={async () => { await api('DELETE', `/api/owner/ideas/${idea.id}`); onClose(); }}>Delete</button>}
        </div>
      </div>
    </div>
  );
}

async function resizeToJpeg(file: File, max = 1600): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}

function PhotoField({ pid, value, onChange, label = 'Photo' }: { pid: string; value: string | null; onChange: (v: string | null) => void; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="field">
      <span>{label}</span>
      <div className="row">
        {value && <img src={value} alt="" style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 8 }} />}
        <input type="file" accept="image/*" disabled={busy} onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try { onChange((await api('POST', `/api/owner/properties/${pid}/media`, { contentType: 'image/jpeg', dataBase64: await resizeToJpeg(file) })).url); } finally { setBusy(false); }
        }} />
        {value && <button type="button" className="btn small ghost" onClick={() => onChange(null)}>Remove</button>}
      </div>
      <span className="small muted" style={{ fontWeight: 400 }}>Use your own photos or ones you have permission to use.</span>
    </div>
  );
}

// ---------------- House, stays, devices, WhatsApp ----------------

function House({ pid, me, onChange }: { pid: string; me: Me; onChange: () => void }) {
  return (
    <div className="stack">
      <Stays pid={pid} />
      <Devices pid={pid} me={me} />
      <WhatsAppSettings me={me} onChange={onChange} />
      <PropertySettings pid={pid} onChange={onChange} />
      <NewProperty onDone={onChange} collapsed />
    </div>
  );
}

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function Stays({ pid }: { pid: string }) {
  const { data, reload } = useLoad<{ stays: any[] }>(`/api/owner/properties/${pid}/stays`);
  const today = new Date();
  today.setHours(16, 0, 0, 0);
  const out = new Date(today.getTime() + 3 * 86400_000);
  out.setHours(10, 0, 0, 0);
  const [f, setF] = useState({ label: '', startsAt: localInput(today), endsAt: localInput(out) });
  const [error, setError] = useState('');
  const [showQr, setShowQr] = useState<string | null>(null);
  return (
    <div className="card stack">
      <h3>Stays</h3>
      <p className="small muted">Each stay has its own private guest link and QR code. It stops working a few hours after checkout, or as soon as you end the stay.</p>
      <div className="split">
        <label className="field"><span>Name (only you see this)</span><input type="text" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Smith family" /></label>
        <div />
        <label className="field"><span>Check-in</span><input type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></label>
        <label className="field"><span>Checkout</span><input type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></label>
      </div>
      {error && <div className="banner danger">{error}</div>}
      <div><button className="btn primary" onClick={async () => { setError(''); try { await api('POST', `/api/owner/properties/${pid}/stays`, { label: f.label, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString() }); reload(); } catch (e) { setError((e as Error).message); } }}>Add stay</button></div>
      <div className="list">
        {data?.stays.map((s) => (
          <div key={s.id} className="card">
            <div className="row">
              <span className={`pill ${s.state === 'current' ? 'published' : s.state === 'upcoming' ? 'draft' : ''}`}>{s.state}</span>
              <strong>{s.label || 'Stay'}</strong>
              <span className="small muted">{when(s.startsAt)} → {when(s.endsAt)}</span>
            </div>
            {(s.state === 'current' || s.state === 'upcoming') && (
              <div className="row" style={{ marginTop: '0.5em' }}>
                <button className="btn small" onClick={() => navigator.clipboard?.writeText(s.link)}>Copy guest link</button>
                <button className="btn small" onClick={() => setShowQr(showQr === s.id ? null : s.id)}>QR code</button>
                <button className="btn small danger" onClick={async () => { await api('POST', `/api/owner/stays/${s.id}/end`); reload(); }}>End stay now</button>
              </div>
            )}
            {showQr === s.id && <div className="qr-card" style={{ marginTop: '0.6em' }}><QR value={s.link} label="Guest link QR code" /><span className="small muted" style={{ wordBreak: 'break-all' }}>{s.link}</span></div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Devices({ pid, me }: { pid: string; me: Me }) {
  const { data, reload } = useLoad<{ devices: any[] }>(`/api/owner/properties/${pid}/devices`);
  const [code, setCode] = useState<{ code: string; expiresAt: string; pairUrl: string } | null>(null);
  return (
    <div className="card stack">
      <h3>House tablets</h3>
      <div className="row">
        <button className="btn primary" onClick={async () => setCode(await api('POST', `/api/owner/properties/${pid}/pairing-codes`, {}))}>Pair a tablet</button>
      </div>
      {code && (
        <div className="banner ok">
          On the tablet, open <strong>{code.pairUrl}</strong> and enter
          <div className="code">{code.code}</div>
          <span className="small">Works once, until {new Date(code.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</span>
        </div>
      )}
      <div className="list">
        {data?.devices.map((d) => (
          <div key={d.id} className="row">
            <span className={`pill ${d.revoked_at ? '' : 'published'}`}>{d.revoked_at ? 'Revoked' : 'Active'}</span>
            <strong>{d.label}</strong>
            <span className="small muted">paired {when(d.paired_at)}{d.last_seen_at ? ` · last seen ${when(d.last_seen_at)}` : ''}</span>
            <div className="spacer" />
            {!d.revoked_at && me.properties.length > 1 && (
              <select style={{ width: 'auto', minHeight: 38 }} value="" onChange={async (e) => { if (e.target.value) { await api('POST', `/api/owner/devices/${d.id}/reassign`, { propertyId: e.target.value }); reload(); } }}>
                <option value="">Move to…</option>
                {me.properties.filter((p) => p.id !== pid).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            {!d.revoked_at && <button className="btn small danger" onClick={async () => { await api('POST', `/api/owner/devices/${d.id}/revoke`); reload(); }}>Revoke</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

function WhatsAppSettings({ me, onChange }: { me: Me; onChange: () => void }) {
  const [num, setNum] = useState(me.owner.whatsapp_number ?? '');
  const [msg, setMsg] = useState('');
  return (
    <div className="card stack">
      <h3>WhatsApp</h3>
      <p className="small muted">Guest questions the guide can’t answer are sent to this number. Reply to the message on WhatsApp, then choose <b>Reply to guest only</b> or <b>Reply &amp; add to guide</b>.</p>
      {!me.whatsapp.serverConfigured && <div className="banner small">WhatsApp isn’t connected on the server yet, so questions only appear in this Inbox. See docs/WHATSAPP.md.</div>}
      <label className="field"><span>Your WhatsApp number (international format)</span><input type="tel" value={num} onChange={(e) => setNum(e.target.value)} placeholder="447700900123" /></label>
      <div className="row">
        <button className="btn" onClick={async () => { try { await api('PATCH', '/api/owner/me', { whatsappNumber: num || null }); setMsg('Saved.'); onChange(); } catch (e) { setMsg((e as Error).message); } }}>Save number</button>
        {me.whatsapp.serverConfigured && me.owner.whatsapp_number && <button className="btn" onClick={async () => { try { await api('POST', '/api/owner/whatsapp/test'); setMsg('Test message sent. Check WhatsApp.'); } catch (e) { setMsg((e as Error).message); } }}>Send a test</button>}
      </div>
      {msg && <div className="small">{msg}</div>}
    </div>
  );
}

function PropertySettings({ pid, onChange }: { pid: string; onChange: () => void }) {
  const { data, reload } = useLoad<any>(`/api/owner/properties/${pid}`);
  const [f, setF] = useState<any>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (data) setF(structuredClone(data)); }, [data]);
  if (!f) return null;
  const b = (k: string, v: unknown) => setF({ ...f, branding: { ...f.branding, [k]: v } });
  const c = (k: string, v: unknown) => setF({ ...f, contacts: { ...f.contacts, [k]: v } });
  const prompts = f.settings.starterPrompts ?? [];
  return (
    <div className="card stack">
      <h3>House details &amp; branding</h3>
      <div className="split">
        <label className="field"><span>Name</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Area</span><input type="text" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></label>
        <label className="field"><span>Timezone</span><input type="text" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></label>
        <label className="field"><span>Tablet returns to the welcome screen after (seconds)</span><input type="number" min={30} value={f.settings.idleSeconds ?? 180} onChange={(e) => setF({ ...f, settings: { ...f.settings, idleSeconds: Number(e.target.value) } })} /></label>
        <label className="field"><span>Latitude (for the forecast)</span><input type="number" step="any" value={f.latitude ?? ''} onChange={(e) => setF({ ...f, latitude: e.target.value === '' ? null : Number(e.target.value) })} /></label>
        <label className="field"><span>Longitude</span><input type="number" step="any" value={f.longitude ?? ''} onChange={(e) => setF({ ...f, longitude: e.target.value === '' ? null : Number(e.target.value) })} /></label>
        <label className="field"><span>Monogram</span><input type="text" value={f.branding.monogram ?? ''} onChange={(e) => b('monogram', e.target.value)} /></label>
        <label className="field"><span>Wordmark</span><input type="text" value={f.branding.wordmark ?? ''} onChange={(e) => b('wordmark', e.target.value)} /></label>
        <label className="field"><span>Welcome</span><input type="text" value={f.branding.welcome ?? ''} onChange={(e) => b('welcome', e.target.value)} /></label>
        <label className="field"><span>Supporting line</span><input type="text" value={f.branding.tagline ?? ''} onChange={(e) => b('tagline', e.target.value)} /></label>
        <label className="field"><span>Symbol in the guest header</span>
          <select value={f.branding.symbol ?? 'house'} onChange={(e) => b('symbol', e.target.value)}>
            <option value="house">House</option><option value="mountain">Mountains</option><option value="trees">Trees</option>
            <option value="waves">Waves</option><option value="castle">Castle</option><option value="sailboat">Boat</option>
          </select>
        </label>
        <label className="field"><span>Main colour</span><input type="text" value={f.branding.primary ?? ''} onChange={(e) => b('primary', e.target.value)} placeholder="#535E3E" /></label>
        <label className="field"><span>Accent colour</span><input type="text" value={f.branding.accent ?? ''} onChange={(e) => b('accent', e.target.value)} placeholder="#C49A2C" /></label>
      </div>
      <PhotoField pid={pid} label="Main house photo (photo frame)" value={f.branding.heroPhoto ?? null} onChange={(v) => b('heroPhoto', v ?? '')} />
      <div className="field">
        <span>More photo-frame pictures</span>
        <div className="row">{(f.branding.idlePhotos ?? []).map((u: string) => <button key={u} type="button" className="btn small ghost" onClick={() => b('idlePhotos', f.branding.idlePhotos.filter((x: string) => x !== u))}><img src={u} alt="" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6 }} /> ✕</button>)}</div>
        <PhotoField pid={pid} label="Add a picture" value={null} onChange={(v) => v && b('idlePhotos', [...(f.branding.idlePhotos ?? []), v])} />
      </div>
      <h3>Urgent contact</h3>
      <p className="small muted">Shown to guests straight away when a question sounds urgent (gas, water leak, locked out…).</p>
      <label className="field"><span>What to tell guests</span><input type="text" value={f.contacts.urgentText ?? ''} onChange={(e) => c('urgentText', e.target.value)} placeholder="For anything urgent at the house, call your host:" /></label>
      <label className="field"><span>Phone</span><input type="tel" value={f.contacts.phone ?? ''} onChange={(e) => c('phone', e.target.value)} /></label>
      <label className="field"><span>Emergency line</span><input type="text" value={f.contacts.emergency ?? ''} onChange={(e) => c('emergency', e.target.value)} /></label>
      <h3>Starter questions</h3>
      {prompts.map((p: any, i: number) => (
        <div key={i} className="split">
          <label className="field"><span>Button</span><input type="text" value={p.label} onChange={(e) => { const n = [...prompts]; n[i] = { ...p, label: e.target.value }; setF({ ...f, settings: { ...f.settings, starterPrompts: n } }); }} /></label>
          <label className="field"><span>Question it asks</span><input type="text" value={p.question} onChange={(e) => { const n = [...prompts]; n[i] = { ...p, question: e.target.value }; setF({ ...f, settings: { ...f.settings, starterPrompts: n } }); }} /></label>
        </div>
      ))}
      <div className="row">
        <button className="btn primary" onClick={async () => {
          try {
            await api('PATCH', `/api/owner/properties/${pid}`, { name: f.name, area: f.area, timezone: f.timezone, latitude: f.latitude, longitude: f.longitude, branding: f.branding, settings: f.settings, contacts: f.contacts });
            setMsg('Saved.'); reload(); onChange();
          } catch (e) { setMsg((e as Error).message); }
        }}>Save house details</button>
        {msg && <span className="small">{msg}</span>}
      </div>
    </div>
  );
}

function NewProperty({ onDone, collapsed }: { onDone: () => void; collapsed?: boolean }) {
  const [open, setOpen] = useState(!collapsed);
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  if (!open) return <div><button className="btn" onClick={() => setOpen(true)}>Add another property</button></div>;
  return (
    <div className="card stack">
      <h3>Add a property</h3>
      <label className="field"><span>Name</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span>Area</span><input type="text" value={area} onChange={(e) => setArea(e.target.value)} /></label>
      <div><button className="btn primary" disabled={!name.trim()} onClick={async () => { const r = await api('POST', '/api/owner/properties', { name, area }); store.set('owner:property', r.id); onDone(); location.reload(); }}>Create</button></div>
    </div>
  );
}
