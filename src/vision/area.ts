/** A part of a picture, in whole percent of its width and height, from the top left corner. */
export type Area = { x: number; y: number; width: number; height: number };

/** Below this there is too little left to judge. */
export const LEAST_PERCENT = 20;

/** Without the top, where a camera at the front of the plate sees the room. */
export const USUAL_AREA: Area = { x: 0, y: 30, width: 100, height: 70 };

export function isArea({ x, y, width, height }: Area): boolean {
  return (
    [x, y, width, height].every(Number.isInteger) &&
    Math.min(x, y) >= 0 &&
    Math.min(width, height) >= LEAST_PERCENT &&
    Math.max(x + width, y + height) <= 100
  );
}

/** From when only the top could be cut off. */
export function areaBelow(cutPercent: number): Area {
  return { x: 0, y: cutPercent, width: 100, height: 100 - cutPercent };
}
