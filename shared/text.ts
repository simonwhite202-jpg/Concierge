// Lexical matching shared by the server (retrieval when no embedding key is set, and as a
// second signal alongside embeddings) and the guest client (offline search of cached guide).

const STOP = new Set(
  'a an and are as at be been but by can could do does did for from get got have has how i if in into is it its me my of on or our please should so that the their them there these this to too up us was we what when where which who why will with would you your yours im ive id any some just tell know want need about thanks thank hi hello there way use using one find through also okay ok possible anywhere somewhere where go goes going put keep store left make sure'.split(
    ' ',
  ),
);

// House-vocabulary synonym groups. Each word maps to a canonical concept so
// "Can I play Spotify through the speakers?" reaches the music guide.
const GROUPS: string[][] = [
  ['music', 'spotify', 'song', 'playlist', 'speaker', 'stereo', 'amplifier', 'amp', 'audio', 'sonos', 'tunes', 'radio', 'apple music'],
  ['bluetooth', 'pair', 'connect', 'airplay'],
  ['wifi', 'wi-fi', 'internet', 'broadband', 'network', 'router'],
  ['password', 'passcode', 'code', 'pin'],
  ['checkout', 'check-out', 'depart', 'departure', 'vacate'],
  ['checkin', 'check-in', 'arrive', 'arrival'],
  ['boot', 'shoe', 'welly', 'wellies', 'wellington', 'footwear', 'trainer'],
  ['wet', 'muddy', 'mud', 'damp', 'soaked', 'soaking', 'rain', 'rainy'],
  ['heating', 'radiator', 'thermostat', 'boiler', 'warm', 'cold', 'chilly', 'heat'],
  ['shower', 'bath', 'hot water'],
  ['tv', 'television', 'telly', 'netflix', 'iplayer', 'remote'],
  ['bin', 'rubbish', 'trash', 'recycling', 'waste', 'refuse', 'garbage'],
  ['laundry', 'washingmachine', 'washer', 'tumbledryer'],
  ['hairdryer', 'hairdrier'],
  ['dishwasher', 'dishes'],
  ['oven', 'cooker', 'hob', 'stove', 'aga', 'grill'],
  ['woodburner', 'log burner', 'fireplace', 'logs', 'kindling', 'firewood'],
  ['key', 'keys', 'lock', 'door', 'keysafe', 'key safe'],
  ['parking', 'park', 'driveway', 'car park'],
  ['towel', 'linen', 'bedding', 'sheet'],
  ['dog', 'pet', 'puppy'],
  ['light', 'lamp', 'switch', 'bulb'],
  ['coffee', 'espresso', 'nespresso', 'kettle'],
  ['time', 'when', 'oclock', 'hour'],
];

const CANON = new Map<string, string>();
for (const g of GROUPS) for (const w of g) CANON.set(stem(w.replace(/[\s-]/g, '')), g[0]);

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('es') && /(sh|ch|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Content terms of a text, canonicalised through the synonym groups. */
export function terms(text: string): string[] {
  const norm = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/wi-fi/g, 'wifi')
    .replace(/check[\s-]?out/g, 'checkout')
    .replace(/check[\s-]?in/g, 'checkin')
    .replace(/hot water/g, 'hotwater')
    .replace(/washing machine/g, 'washingmachine')
    .replace(/tumble[\s-]?dryer/g, 'tumbledryer')
    .replace(/hair[\s-]?dr[yi]er/g, 'hairdryer')
    .replace(/log burner/g, 'logburner')
    .replace(/key safe/g, 'keysafe')
    .replace(/apple music/g, 'applemusic');
  const out: string[] = [];
  for (const raw of norm.split(/[^a-z0-9]+/)) {
    if (!raw || STOP.has(raw)) continue;
    const s = stem(raw);
    out.push(CANON.get(s) ?? CANON.get(raw) ?? s);
  }
  return out;
}

export interface Doc {
  id: string;
  title: string;
  body: string;
  aliases?: string[];
}

export interface LexicalHit {
  id: string;
  score: number;
  coverage: number; // share of the question's distinct terms found in the doc
  missing: string[];
}

/** Small BM25-flavoured scorer; guides are tens to hundreds of entries so this runs in memory. */
export function lexicalSearch(question: string, docs: Doc[]): LexicalHit[] {
  const q = [...new Set(terms(question))];
  if (!q.length || !docs.length) return [];
  const docTerms = docs.map((d) => {
    const head = terms(`${d.title} ${(d.aliases ?? []).join(' ')}`);
    const body = terms(d.body);
    const tf = new Map<string, number>();
    for (const t of head) tf.set(t, (tf.get(t) ?? 0) + 2);
    for (const t of body) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { tf, len: head.length * 2 + body.length };
  });
  const avg = docTerms.reduce((a, d) => a + d.len, 0) / docTerms.length || 1;
  const df = new Map<string, number>();
  for (const d of docTerms) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length;
  return docs
    .map((doc, i) => {
      const { tf, len } = docTerms[i];
      let score = 0;
      const missing: string[] = [];
      for (const t of q) {
        const f = tf.get(t) ?? 0;
        if (!f) {
          missing.push(t);
          continue;
        }
        const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
        score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (len / avg)));
      }
      return { id: doc.id, score, coverage: (q.length - missing.length) / q.length, missing };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Split a guide body into numbered steps when it is written as a list. */
export function extractSteps(body: string): { intro: string; steps: string[] } {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const steps: string[] = [];
  const intro: string[] = [];
  for (const l of lines) {
    const m = l.match(/^(?:\d+[.)]|[-*•])\s+(.*)$/);
    if (m) steps.push(m[1]);
    else if (!steps.length) intro.push(l);
    else steps[steps.length - 1] += ` ${l}`;
  }
  return { intro: intro.join(' '), steps };
}
