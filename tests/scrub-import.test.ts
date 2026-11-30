import { describe, expect, it } from 'vitest';
import { importText } from '../server/services/importer.js';
import { demoAdapter, scrubPersonal } from '../server/services/model.js';

describe('removing personal details before publishing', () => {
  it.each([
    ['Hi Sarah! Leave wet boots on the rack in the boot room. Thanks, Simon', 'Leave wet boots on the rack in the boot room.'],
    ['Hi both! Leave wet boots on the heated rack by the back door. Simon', 'Leave wet boots on the heated rack by the back door.'],
    ['Leave them in the porch.\n- Simon', 'Leave them in the porch.'],
    ['Call me on 07700 900123 or simon@example.com', 'Call me on [number removed] or [contact removed]'],
  ])('%s', (input, out) => expect(scrubPersonal(input)).toBe(out));

  it('demo generalize keeps the instructions', async () => {
    const g = await demoAdapter.generalize('Where do wet boots go?', 'Hi Tom, on the rack in the boot room. Cheers');
    expect(g).toEqual({ title: 'Where do wet boots go?', body: 'on the rack in the boot room.' });
  });
});

describe('handbook import', () => {
  it('splits a pasted handbook into titled drafts with their source', () => {
    const r = importText('Playing music\nSwitch the amplifier on at the plug and press its power button.\n\nHEATING\nThe thermostat is in the hall. Turn the dial to 20.\n', 'Coillemore House handbook');
    expect(r.sections.map((s) => s.title)).toEqual(['Playing music', 'Heating']);
    expect(r.sections[0].sourceRef).toBe('Coillemore House handbook');
  });
});
