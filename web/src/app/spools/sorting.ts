import type { Spool } from '../api/types';
import { HEX_COLOR } from '../ui/format';

export const COLORS = [
  { name: 'White', dot: '#ffffff' },
  { name: 'Grey', dot: '#9a9a9a' },
  { name: 'Black', dot: '#1c1c1e' },
  { name: 'Brown', dot: '#7a5236' },
  { name: 'Red', dot: '#d0312d' },
  { name: 'Pink', dot: '#f29bb0' },
  { name: 'Orange', dot: '#f28c28' },
  { name: 'Yellow', dot: '#f2c81e' },
  { name: 'Green', dot: '#4fae5a' },
  { name: 'Blue', dot: '#3f7fd9' },
  { name: 'Purple', dot: '#8a5cc7' },
] as const;
export type ColorName = (typeof COLORS)[number]['name'];

export const SORTS = {
  name: 'Name',
  most: 'Most left',
  least: 'Least left',
  color: 'Color',
  newest: 'Newest first',
} as const;
export type Sort = keyof typeof SORTS;

/** The everyday name of a color, so that all blues are found together. */
export function colorName(hex = ''): ColorName | undefined {
  if (!HEX_COLOR.test(hex)) return undefined;
  const [red, green, blue] = [1, 3, 5].map(
    (at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255,
  );
  const [max, min] = [Math.max(red, green, blue), Math.min(red, green, blue)];
  const [light, range] = [(max + min) / 2, max - min];
  // Little color in it: cotton white and warm greys count as white and grey.
  if (range < 0.12) return light > 0.85 ? 'White' : light < 0.2 ? 'Black' : 'Grey';

  const sector =
    max === red
      ? (green - blue) / range
      : max === green
        ? 2 + (blue - red) / range
        : 4 + (red - green) / range;
  const hue = (sector * 60 + 360) % 360;
  if (hue < 20 || hue >= 330)
    return light > 0.65 ? 'Pink' : hue >= 10 && light < 0.3 ? 'Brown' : 'Red';
  if (hue < 45) return light < 0.42 || range < 0.35 ? 'Brown' : 'Orange';
  if (hue < 70) return 'Yellow';
  if (hue < 170) return 'Green';
  if (hue < 255) return 'Blue';
  return light > 0.75 && hue > 290 ? 'Pink' : 'Purple';
}

/** The spools in one of these colors, or all of them when none is chosen. */
export function withColors(spools: Spool[], colors: ReadonlySet<ColorName>): Spool[] {
  if (!colors.size) return spools;
  return spools.filter((spool) => {
    const name = colorName(spool.color);
    return name !== undefined && colors.has(name);
  });
}

/** Less than a gram is nothing to print with. */
export const isEmpty = (spool: Spool) => spool.remainingGrams < 1;

const byName = (a: Spool, b: Spool) => a.name.localeCompare(b.name, undefined, { numeric: true });
const colorIndex = (spool: Spool) => {
  const index = COLORS.findIndex(({ name }) => name === colorName(spool.color));
  return index < 0 ? COLORS.length : index;
};

/** Empty spools come last, whatever the order. */
export function sortSpools(spools: Spool[], sort: Sort): Spool[] {
  const orders: Record<Sort, (a: Spool, b: Spool) => number> = {
    name: byName,
    most: (a, b) => b.remainingGrams - a.remainingGrams || byName(a, b),
    least: (a, b) => a.remainingGrams - b.remainingGrams || byName(a, b),
    color: (a, b) => colorIndex(a) - colorIndex(b) || byName(a, b),
    // The server lists them in the order they were added.
    newest: (a, b) => spools.indexOf(b) - spools.indexOf(a),
  };
  return spools.toSorted((a, b) => Number(isEmpty(a)) - Number(isEmpty(b)) || orders[sort](a, b));
}
