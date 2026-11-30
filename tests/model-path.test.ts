import { afterEach, describe, expect, it } from 'vitest';
import type { ModelAdapter } from '../server/services/model.js';
import { demoAdapter } from '../server/services/model.js';
import { publishMusic, setup } from './helpers.js';

let h: Awaited<ReturnType<typeof setup>>;
afterEach(() => h?.close());

const stub = (compose: ModelAdapter['compose']): ModelAdapter => ({ ...demoAdapter, name: 'gemini', compose });

describe('model output is checked before a guest sees it', () => {
  it('drops answers that cite no retrieved source', async () => {
    h = await setup({ model: stub(async () => ({ status: 'answered', answer: 'The device is called COILLEMORE-AMP.', steps: [], sourceIds: ['made-up'] })) });
    await publishMusic(h, await h.ownerLogin());
    const phone = await h.phoneGuest(await h.stayToken());
    const a = await phone.ask('What is the Bluetooth name of the amplifier?');
    expect(a.kind).toBe('unknown');
    expect(JSON.stringify(a)).not.toContain('COILLEMORE-AMP');
  });

  it('passes through a grounded partial answer with its source and offers the host', async () => {
    let seen: string[] = [];
    h = await setup({
      model: stub(async (_p, _q, ex) => {
        seen = ex.map((e) => e.title);
        return { status: 'partial', answer: 'The guide does not give the Bluetooth name; select the amplifier in Bluetooth settings.', steps: [], sourceIds: [ex[0].id] };
      }),
    });
    await publishMusic(h, await h.ownerLogin());
    const phone = await h.phoneGuest(await h.stayToken());
    const a = await phone.ask('How do I connect my phone to the music speakers by bluetooth?');
    expect(seen).toEqual(['Playing music']); // only approved, guest-visible excerpts reach the model
    expect(a).toMatchObject({ kind: 'partial', offerHost: true });
    expect(a.sources[0].label).toBe('House guide · Playing music');
  });

  it('falls back to the approved text when the model call fails on a strong match', async () => {
    h = await setup({ model: stub(async () => { throw new Error('timeout'); }) });
    await publishMusic(h, await h.ownerLogin());
    const phone = await h.phoneGuest(await h.stayToken());
    const a = await phone.ask('How do I play music from my phone?');
    expect(a.kind).toBe('answered');
    expect(a.steps.join(' ')).toContain('BLUE');
  });
});
