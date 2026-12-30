/**
 * How the seal holds the spool on its nose. Everything is in the units of the drawing in
 * `balancing-seal.ts`: the nose is at the top of the head, and the head turns around the neck.
 */

/** `turn` never ends, the others do. */
export type Act = 'rest' | 'turn' | 'sway' | 'throw';

export type Pose = {
  /** Degrees. */
  head: number;
  /** Height of the body, 1 when it does nothing. */
  body: number;
  spool: { x: number; y: number };
};

const NOSE = { x: 584, y: 116 };
export const NECK = { x: 545, y: 520 };
export const GROUND = 897;
const RADIUS = 200;
const THROW = { start: 0.35, land: 1.55, end: 2.1, height: 250 };
const RAD = Math.PI / 180;

/** Seconds until the seal is calm again. */
export const LENGTH: Record<Act, number> = {
  ...{ rest: 0, turn: Number.POSITIVE_INFINITY },
  ...{ sway: 4, throw: THROW.end },
};
/** When the thrown spool is at the top. There the empty one becomes a full one. */
export const SWAP = (THROW.start + THROW.land) / 2;

/** Degrees that the spool turns in a second. */
export function spin(act: Act, time: number): number {
  if (act === 'turn') return 200;
  if (act === 'sway') return 60 * fade(time);
  return act === 'throw' && time > THROW.start && time < THROW.land ? 600 : 0;
}

/** `size` is how large the spool is drawn. */
export function poseAt(act: Act, time: number, size: number): Pose {
  let [head, lean, body, up] = [0, 0, 1, 0];
  if (act === 'turn') {
    head = Math.sin(time * 2.1) * 2.2;
    lean = -Math.sin(time * 2.1 - 0.5) * 5;
  } else if (act === 'sway') {
    head = Math.sin(time * 1.6) * 2 * fade(time);
    lean = -Math.sin(time * 1.6 - 0.5) * 5 * fade(time);
  } else if (act === 'throw' && time < THROW.end) {
    const flown = (time - THROW.start) / (THROW.land - THROW.start);
    if (flown < 0) body -= 0.05 * Math.sin(((time / THROW.start) * Math.PI) / 2);
    else if (flown < 1) {
      up = 4 * flown * (1 - flown) * THROW.height;
      body -= 0.05 * Math.max(0, 1 - flown * 8);
    } else body -= 0.05 * Math.sin(((time - THROW.land) / (THROW.end - THROW.land)) * Math.PI);
  }
  const [turned, leaning] = [head * RAD, (head + lean) * RAD];
  const [dx, dy] = [NOSE.x - NECK.x, NOSE.y - NECK.y];
  const nose = {
    x: NECK.x + dx * Math.cos(turned) - dy * Math.sin(turned),
    y: NECK.y + dx * Math.sin(turned) + dy * Math.cos(turned),
  };
  return {
    ...{ head, body },
    spool: {
      x: nose.x + Math.sin(leaning) * RADIUS * size,
      y: GROUND + (nose.y - GROUND) * body - Math.cos(leaning) * RADIUS * size - up,
    },
  };
}

/** Starts and ends calm. */
function fade(time: number): number {
  return time < LENGTH.sway ? Math.sin((time / LENGTH.sway) * Math.PI) : 0;
}
