import { afterEach, describe, expect, it } from 'vitest';
import { fetchPage, htmlToText, isPrivateAddress } from '../server/services/web-import.js';
import { importText } from '../server/services/importer.js';
import { setup } from './helpers.js';

const FAQ = `<!doctype html><html><head><title>Coillemore House – Guest FAQ</title><script>var x = 1;</script></head>
<body><nav><a href="/">Home</a> <a href="/book">Book</a></nav>
<main>
  <h1>Frequently asked questions</h1>
  <h2>What time is check-out?</h2><p>Check-out is by 10am. Please leave the keys in the key safe by the front door.</p>
  <h2>How do I turn the heating on?</h2>
  <ol><li>Find the thermostat in the hall.</li><li>Turn the dial clockwise to 20&deg;C or warmer.</li></ol>
  <h3>Where are the bins?</h3><p>Bins are beside the shed. Recycling goes in the blue bin &amp; general waste in the black one.</p>
  <p>Lorem ipsum filler so the main block is long enough to be chosen as the page content. More filler text here, and some more.</p>
</main><footer>© 2026 Somebody</footer></body></html>`;

describe('web page import', () => {
  it('turns an FAQ page into question-titled sections without menus or scripts', () => {
    const { text, title } = htmlToText(FAQ);
    expect(title).toBe('Coillemore House – Guest FAQ');
    expect(text).not.toMatch(/var x|Book|Somebody/);
    const sections = importText(text, title).sections;
    const titles = sections.map((s) => s.title);
    expect(titles).toContain('What time is check-out?');
    expect(titles).toContain('How do I turn the heating on?');
    expect(sections.find((s) => s.title.startsWith('How do I turn'))!.body).toMatch(/- Find the thermostat/);
    expect(sections.find((s) => s.title === 'Where are the bins?')!.body).toContain('blue bin & general');
  });

  it('refuses private and local addresses', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) expect(isPrivateAddress(ip)).toBe(true);
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    await expect(fetchPage('http://127.0.0.1:8787/admin')).rejects.toThrow(/public/);
    await expect(fetchPage('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/public/);
    await expect(fetchPage('file:///etc/passwd')).rejects.toThrow(/https/);
  });

  it('checks every redirect hop', async () => {
    const fake = (async (u: URL) =>
      u.hostname === '93.184.216.34' ? new Response('', { status: 302, headers: { location: 'http://10.0.0.5/secret' } }) : new Response('nope')) as any;
    await expect(fetchPage('http://93.184.216.34/start', fake)).rejects.toThrow(/public/);
    const ok = (async () => new Response(FAQ, { headers: { 'content-type': 'text/html' } })) as any;
    const page = await fetchPage('http://93.184.216.34/faq', ok);
    expect(page.kind).toBe('html');
  });
});

describe('import API', () => {
  let h: Awaited<ReturnType<typeof setup>>;
  afterEach(() => h?.close());

  it('pasted FAQ text becomes drafts with the question kept as an alias', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const pid = h.seeded.propertyId;
    const r = await owner('POST', `/api/owner/properties/${pid}/guide/import`, { filename: 'Guest FAQ', text: 'Can we bring a dog?\nYes, one well-behaved dog is welcome. Please keep it off the beds.\n\nIs there parking?\nThere is space for two cars on the gravel drive.' });
    expect(r.status).toBe(200);
    expect(r.json.drafts).toBe(2);
    const g = (await owner('GET', `/api/owner/properties/${pid}/guide`)).json.entries;
    const dog = g.find((e: any) => e.title === 'Can we bring a dog?');
    expect(dog).toMatchObject({ status: 'draft' });
    expect(dog.aliases).toContain('Can we bring a dog?');
  });

  it('URL import refuses local addresses', async () => {
    h = await setup();
    const owner = await h.ownerLogin();
    const r = await owner('POST', `/api/owner/properties/${h.seeded.propertyId}/guide/import-url`, { url: 'http://localhost:8787/api/owner/me' });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/public/);
  });
});
