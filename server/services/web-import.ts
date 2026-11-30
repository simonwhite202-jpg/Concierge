// Read a public web page (or PDF link) the owner gives us and turn it into guide drafts.
// Guarded against requests to private networks; size- and time-limited; drafts only.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError } from './context.js';

const MAX_BYTES = 3 * 1024 * 1024;

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return true;
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

async function assertPublic(u: URL) {
  if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'Use a web address starting with https://');
  if (u.username || u.password) throw new HttpError(400, 'That address includes a login, which isn’t supported.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
  if (!addrs.length) throw new HttpError(400, 'That web address couldn’t be found.');
  if (addrs.some(isPrivateAddress)) throw new HttpError(400, 'Only public web pages can be imported.');
}

export type Fetched = { kind: 'html' | 'text'; text: string; title: string } | { kind: 'pdf'; data: Uint8Array };

export async function fetchPage(raw: string, fetchImpl: typeof fetch = fetch): Promise<Fetched> {
  let url: URL;
  const r = raw.trim();
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(r) ? r : `https://${r}`); } catch { throw new HttpError(400, 'That doesn’t look like a web address.'); }
  // Follow redirects by hand so each hop is checked.
  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'HouseConcierge/1.0 (guide import)', accept: 'text/html,text/plain,application/pdf;q=0.9,*/*;q=0.5' } })
      .catch(() => { throw new HttpError(400, 'Couldn’t reach that page. Check the address, or paste the text instead.'); });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url); continue; }
    break;
  }
  if (!res || !res.ok) throw new HttpError(400, `That page returned an error (${res?.status ?? 'no response'}). If it needs a login, paste the text instead.`);
  const type = res.headers.get('content-type') ?? '';
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new HttpError(400, 'That page is too large to import. Paste the relevant part instead.');
  if (/pdf/i.test(type) || url.pathname.toLowerCase().endsWith('.pdf')) return { kind: 'pdf', data: buf };
  const body = new TextDecoder().decode(buf);
  if (/html/i.test(type) || /^\s*</.test(body)) {
    const { text, title } = htmlToText(body);
    return { kind: 'html', text, title: title || url.hostname };
  }
  return { kind: 'text', text: body, title: url.hostname };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', pound: '£' };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m);

/** Readable text from HTML: drops scripts, menus and footers; headings become section titles. */
export function htmlToText(html: string): { text: string; title: string } {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim());
  let h = html.replace(/<!--[\s\S]*?-->/g, '');
  // Prefer the main content when the page marks it.
  const main = h.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? h.match(/<article[\s\S]*?<\/article>/i)?.[0];
  if (main && main.replace(/<[^>]+>/g, '').trim().length > 200) h = main;
  h = h
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|template|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner) => `\n\n\u0001${inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`)
    .replace(/<(dt|summary)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner) => `\n\n\u0001${inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|li|tr|dd|ul|ol|table|blockquote|details)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decode(h)
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    // A heading sits directly on its content so it is read as that section's title.
    .replace(/\u0001([^\n]*)\n+(?!\u0001)/g, '$1\n')
    .replace(/\u0001/g, '')
    .trim();
  return { text, title };
}
