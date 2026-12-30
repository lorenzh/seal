import type { Area } from '../api/types';

/** The smallest part of a picture that the server takes, in percent. */
const LEAST = 20;
export const WHOLE: Area = { x: 0, y: 0, width: 100, height: 100 };

export type Point = { x: number; y: number };
export type Corner = { right: boolean; bottom: boolean };

const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function sameArea(a: Area, b: Area): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Between two corners. When it is too small, it grows away from the first one, or back when there is an edge. */
export function areaBetween(from: Point, to: Point): Area {
  const side = (a: number, b: number): [number, number] => {
    const [start, end] = [Math.round(within(a, 0, 100)), Math.round(within(b, 0, 100))];
    const size = Math.max(LEAST, Math.abs(end - start));
    return [within(end < start ? start - size : start, 0, 100 - size), size];
  };
  const [[x, width], [y, height]] = [side(from.x, to.x), side(from.y, to.y)];
  return { x, y, width, height };
}

/** Moves one corner to a point, and the opposite one stays where it is. */
export function withCorner(area: Area, corner: Corner, to: Point): Area {
  const side = (start: number, size: number, last: boolean, at: number): [number, number] => {
    const end = start + size;
    if (last) return [start, Math.round(within(at, start + LEAST, 100)) - start];
    const next = Math.round(within(at, 0, end - LEAST));
    return [next, end - next];
  };
  const [x, width] = side(area.x, area.width, corner.right, to.x);
  const [y, height] = side(area.y, area.height, corner.bottom, to.y);
  return { x, y, width, height };
}

export function moved(area: Area, by: Point): Area {
  return {
    ...area,
    x: Math.round(within(area.x + by.x, 0, 100 - area.width)),
    y: Math.round(within(area.y + by.y, 0, 100 - area.height)),
  };
}
