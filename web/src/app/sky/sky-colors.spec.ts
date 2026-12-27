import { isNight, skyHour, sunHours } from './sky-colors';

it('puts sunrise and sunset where they belong on the drawn day', () => {
  const day = new Date(2026, 11, 27);
  const [rise, set] = sunHours(day);
  const at = (hour: number) => new Date(2026, 11, 27, Math.floor(hour), (hour % 1) * 60);
  expect(rise).toBeLessThan(set);
  expect(isNight(skyHour(at(rise - 0.1)))).toBe(true);
  expect(isNight(skyHour(at(rise + 0.1)))).toBe(false);
  expect(isNight(skyHour(at(set - 0.1)))).toBe(false);
  expect(isNight(skyHour(at(set + 0.1)))).toBe(true);
});
