import type { Check } from '../api/types';
import { rhythmOf } from '../settings/monitoring-page';
import { verdictOf } from './verdict';

const FINE = { loose: 0.1, tangle: 0.69, strand: 0.2, blob: 0.1, visible: 0.9 };
const verdict = (check: Partial<Check>) =>
  verdictOf({ answers: FINE, problem: null, ...check } as Check, 0.7);

describe('verdictOf', () => {
  it('names only what the model is sure about', () => {
    expect(verdict({})).toEqual({ text: 'Nothing found', bad: false });
    expect(verdict({ answers: { ...FINE, tangle: 0.7, blob: 1 } })).toEqual({
      text: 'Looks like loose strands and a lump at the nozzle',
      bad: true,
    });
  });

  it('does not call a print fine that nobody could see', () => {
    expect(verdict({ answers: { ...FINE, visible: 0.1 } }).text).toContain('Cannot see');
    const failed = verdict({ answers: null, problem: 'TypeSafe cannot be reached' });
    expect(failed).toEqual({ text: 'TypeSafe cannot be reached', bad: true });
  });
});

it('says in words how often slicer looks', () => {
  const times = { firstLayers: 3, firstMinutes: 1, laterMinutes: 5 };
  expect(rhythmOf(times)).toBe('slicer looks every minute up to layer 3, then every 5 minutes.');
  expect(rhythmOf({ ...times, firstLayers: 0 })).toBe('slicer looks every 5 minutes.');
});
