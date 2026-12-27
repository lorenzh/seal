/** The sky of losoft.dev: its colours by hour, for a fixed day with sunrise at 6:00 and sunset at 18:27. */

const SUNRISE = 6;
const SUNSET = 18.45;

/** Hour, then the colour at the top, the middle and the bottom. */
const STOPS: [number, string, string, string][] = [
  [0, '0a1033', '1b2557', '37407c'],
  [4.5, '28186c', '5c2a8a', 'bc4c88'],
  [5.99, '35207c', '6c2f92', 'f27c6c'],
  [6, '8f9cee', 'e6b6e6', 'ffab88'],
  [9, '74acf8', 'c4daff', 'ffeadb'],
  [12.5, '62a4f8', 'b4d3ff', 'eef6ff'],
  [16, '7fb2ff', 'cfe0ff', 'ffd3c4'],
  [18.44, '8f9cee', 'e6b6e6', 'ffab88'],
  [18.45, '35207c', '6c2f92', 'f27c6c'],
  [19.3, '28186c', '5c2a8a', 'bc4c88'],
  [21.5, '0d1440', '222b64', '474a86'],
  [24, '0a1033', '1b2557', '37407c'],
];

const parts = (hex: string) => [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

export function skyColors(hour: number): string[] {
  const next = Math.max(
    1,
    STOPS.findIndex(([at]) => at > hour),
  );
  const [from, ...a] = STOPS[hour >= 24 ? STOPS.length - 2 : next - 1];
  const [to, ...b] = STOPS[hour >= 24 ? STOPS.length - 1 : next];
  const share = (hour - from) / (to - from);
  return a.map((color, k) => {
    const end = parts(b[k]);
    return `rgb(${parts(color).map((value, n) => Math.round(value + (end[n] - value) * share))})`;
  });
}

export const isNight = (hour: number) => hour < SUNRISE || hour >= SUNSET;

/** How well the stars show, from 0 to 1. */
export const starlight = (hour: number) =>
  Math.min(1, Math.max(0, hour > 12 ? (hour - 18.6) / 2.2 : (5.4 - hour) / 1.5));

/** Sunrise and sunset on the local clock. The place is a guess: the latitude of Germany, and 10° east there. */
export function sunHours(now: Date): [number, number] {
  const rad = Math.PI / 180;
  const latitude = 50 * rad;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const standardOffset = Math.max(
    ...[0, 6].map((month) => new Date(now.getFullYear(), month, 1).getTimezoneOffset()),
  );
  const longitude = zone === 'Europe/Berlin' ? 10 : -standardOffset / 4;
  const dayOfYear =
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) -
      Date.UTC(now.getFullYear(), 0, 0)) /
    864e5;
  const b = (2 * Math.PI * (dayOfYear - 81)) / 365;
  const declination = 23.45 * rad * Math.sin(b);
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const x =
    (Math.sin(-0.833 * rad) - Math.sin(latitude) * Math.sin(declination)) /
    (Math.cos(latitude) * Math.cos(declination));
  const half = Math.acos(x) / rad / 15;
  const noon = 12 - longitude / 15 - equation / 60 - now.getTimezoneOffset() / 60;
  return [noon - half, noon + half];
}

/** The hour of the drawn day that belongs to the real time, so that the real sunset has its colours. */
export function skyHour(now: Date): number {
  const [rise, set] = sunHours(now);
  const hour = now.getHours() + now.getMinutes() / 60;
  if (hour >= rise && hour < set) {
    return SUNRISE + ((hour - rise) / (set - rise)) * (SUNSET - SUNRISE);
  }
  return hour < rise
    ? (hour / rise) * SUNRISE
    : SUNSET + ((hour - set) / (24 - set)) * (24 - SUNSET);
}
