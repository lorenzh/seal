import { RequestError } from './request-error.ts';

const SAME_HEIGHT_MM = 0.001;
/** Orca writes other comments for Bambu Lab printers. */
const LAYER = /^;(?:LAYER_CHANGE\r?\n;Z:| CHANGE_LAYER\r?\n; Z_HEIGHT: )(.+)$/gm;

/**
 * Has the printer wait when everything up to each height is printed. Orca could do that in its
 * layer change G-code, but support has layers of its own there and would pause more than once.
 * Returns the heights that are really printed by then.
 */
export function addPauses(
  gcode: string,
  heights: number[],
  command: string,
): { gcode: string; pauses: number[] } {
  if (command.trim() === '') throw new RequestError('This printer profile has no pause command');
  const layers = [...gcode.matchAll(LAYER)].map((found) => ({
    start: found.index,
    z: Number(found[1]),
  }));
  if (layers.some(({ z }, i) => z < (layers[i - 1]?.z ?? 0))) {
    throw new RequestError('A pause needs all parts printed layer by layer, not one after another');
  }

  const stops = new Map<number, number>();
  for (const height of heights) {
    const next = layers.findIndex(({ z }) => z > height + SAME_HEIGHT_MM);
    const [done, following] = [layers[next - 1], layers[next]];
    if (!done || !following) {
      const [first, last] = [layers[0]?.z ?? 0, layers.at(-2)?.z ?? 0];
      throw new RequestError(
        `There is no pause at ${height} mm. This print can pause from ${first} to ${last} mm`,
      );
    }
    stops.set(following.start, done.z);
  }

  const parts: string[] = [];
  let from = 0;
  for (const start of [...stops.keys()].sort((a, b) => a - b)) {
    parts.push(gcode.slice(from, start), `;PAUSE_PRINT\n${command.trim()}\n`);
    from = start;
  }
  return {
    gcode: [...parts, gcode.slice(from)].join(''),
    pauses: [...stops.values()].sort((a, b) => a - b),
  };
}
