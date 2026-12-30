import type { Check } from '../api/types';
import { rhythmOf } from '../settings/monitoring-page';
import { byCamera, isFileOf, perPhoto, resultOf, scoreText, verdictOf } from './verdict';

const FINE = { loose: 0.1, tangle: 0.34, strand: 0.2, blob: 0.1, visible: 0.9 };
const SURE = { loose: 0.65, tangle: 0.35, strand: 0.7, blob: 0.7 };
const verdict = (check: Partial<Check>) =>
  verdictOf({ answers: FINE, problem: null, ...check } as Check, SURE);

describe('verdictOf', () => {
  it('names only what the model is sure about', () => {
    expect(verdict({})).toEqual({ text: 'Nothing found', bad: false });
    expect(verdict({ answers: { ...FINE, loose: 0.64, tangle: 0.35, blob: 1 } })).toEqual({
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

it('says in one line what the checks of a print saw', () => {
  const text = (checks: number, found = 0, failed = 0) => resultOf({ checks, found, failed });
  expect(text(1)).toEqual({ text: '1 check, nothing found', bad: false });
  expect(text(9, 2, 1)).toEqual({ text: '9 checks, 2 with a possible problem', bad: true });
  expect(text(9, 0, 1).text).toBe('9 checks, nothing found, 1 without an answer');
  // Nobody looked, so that is no good news.
  expect(text(3, 0, 3)).toEqual({ text: '3 checks, none with an answer', bad: true });
});

it('knows which job a file on the printer belongs to', () => {
  const id = '01a2c62e-b83e-7580-bdd5-c0826f7b1406';
  expect(isFileOf('Ramen_braun_3-6f7b1406.gcode', id)).toBe(true);
  expect(isFileOf('Ramen_braun_2-83a56fc5.gcode', id)).toBe(false);
  expect(isFileOf('', id)).toBe(false);
});

it('says in words how often Seal looks', () => {
  const times = { firstLayers: 3, firstMinutes: 1, laterMinutes: 5 };
  expect(rhythmOf(times)).toBe('Seal looks every minute up to layer 3, then every 5 minutes.');
  expect(rhythmOf({ ...times, firstLayers: 0 })).toBe('Seal looks every 5 minutes.');
});

it('shows missed problems even when most checks were fine', () => {
  const score = { problems: 1, noticed: 0, fine: 8, falseAlarms: 0 };
  expect(scoreText(score)).toEqual(['Noticed 0 of 1 problem.', '0 false alarms on 8 fine checks.']);
  expect(scoreText({ ...score, problems: 0, fine: 0 })).toEqual([]);
});

it('reads the answers about each photo, also from checks that have none', () => {
  const raw = {
    photos: [{ answers: { loose: { noul: 0.504 } } }, { answers: { loose: { noul: 0 } } }],
  };
  expect(perPhoto(raw, 'loose')).toEqual([50, 0]);
  expect(perPhoto(raw, 'blob')).toEqual([]);
  expect(perPhoto({ answers: { loose: { noul: 0.5 } } }, 'loose')).toEqual([]);
  expect(perPhoto(null, 'loose')).toEqual([]);
});

it('knows whose photos they are, also for checks from before there were several cameras', () => {
  const sure = { loose: 0.7, tangle: 0.5, strand: 0.7, blob: 0.7 };
  expect(byCamera({ cameras: null, photos: 3 }, sure)).toMatchObject([
    { name: '', numbers: [0, 1, 2] },
  ]);
  const one = { own: false, photos: 5, answers: { loose: 0.1 }, problem: null };
  const all = [
    { ...one, name: 'From the printer' },
    { ...one, name: 'Side', own: true, photos: 0, answers: null, problem: 'It cannot be reached' },
    { ...one, name: 'Top', own: true, photos: 2, answers: { loose: 0.9 } },
  ];
  expect(byCamera({ cameras: all.slice(0, 1), photos: 5 }, sure)[0]?.name).toBe('');
  expect(byCamera({ cameras: all, photos: 7 }, sure)).toEqual([
    { name: 'From the printer', text: 'Nothing found', bad: false, numbers: [0, 1, 2, 3, 4] },
    { name: 'Side', text: 'It cannot be reached', bad: true, numbers: [] },
    { name: 'Top', text: 'Looks like a part came off', bad: true, numbers: [5, 6] },
  ]);
});
