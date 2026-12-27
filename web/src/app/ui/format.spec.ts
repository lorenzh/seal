import { duration, grams, modelTitle, shortName } from './format';

it('writes durations the way people say them', () => {
  expect([20, 511, 3_600, 10_656].map(duration)).toEqual(['1 min', '9 min', '1 h', '2 h 58 min']);
});

it('shows small weights more exactly', () => {
  expect([2.5593, 447.33].map(grams)).toEqual(['2.6 g', '447 g']);
});

it('takes the ending and the job id off a file name', () => {
  expect(['bracket.stl', 'bracket-c894c8a8.gcode', 'v2-final.gcode'].map(modelTitle)).toEqual([
    ...['bracket', 'bracket', 'v2-final'],
  ]);
});

it('leaves the printer out of a profile name', () => {
  expect(shortName('CR-PLA @Ender-3 V3 KE-all')).toBe('CR-PLA');
});
