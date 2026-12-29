import type { BuildSpace } from '../api/types';

/** The printed lines of a G-code file from Orca, ready for the graphics card. */
export type Toolpath = {
  /** Four numbers per line: x and y of its start, x and y of its end. */
  ends: Float32Array;
  /** Four numbers per line: z of its top, width, height, kind. */
  shapes: Float32Array;
  /** How many lines are printed when a layer is finished. */
  layerEnds: Uint32Array;
  /** After how many layers the printer waits for someone. */
  pauses: number[];
  /** Undefined when the G-code does not tell it. */
  plate?: PlateArea;
};

/** From and to on both axes, in millimeters. */
export type PlateArea = Pick<BuildSpace, 'x' | 'y'>;

export const KIND = { outside: 0, inside: 1, support: 2 } as const;

const OUTSIDE = /^(Outer wall|Overhang wall|Top surface|Bottom surface|Bridge|Ironing)/;
const SUPPORT = /^(Support|Skirt|Brim)/;
/** What makes the usual firmwares wait. */
const PAUSE = /^(PAUSE|M0|M1|M25|M226|M600|M601|M400 U1)\b/i;
/** Orca writes these comments for Bambu Lab printers, and shorter ones for all others. */
const BAMBU: [string, string][] = [
  ['; CHANGE_LAYER', ';LAYER_CHANGE'],
  ['; FEATURE: ', ';TYPE:'],
  ['; LINE_WIDTH: ', ';WIDTH:'],
  ['; LAYER_HEIGHT: ', ';HEIGHT:'],
];
const ARC_STEP_MM = 1;

class Numbers {
  private data = new Float32Array(1 << 16);
  length = 0;

  push(a: number, b: number, c: number, d: number): void {
    if (this.length + 4 > this.data.length) {
      const larger = new Float32Array(this.data.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
    this.data[this.length++] = d;
  }

  finish(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

export class GcodeReader {
  private readonly ends = new Numbers();
  private readonly shapes = new Numbers();
  private readonly layerEnds: number[] = [];
  private readonly pauses = new Set<number>();
  private plate?: PlateArea;
  private x = 0;
  private y = 0;
  private z = 0;
  private e = 0;
  private relative = false;
  private width = 0.4;
  private height = 0.2;
  private kind: number = KIND.inside;
  /** Before the first layer the printer only cleans its nozzle. */
  private started = false;

  line(line: string): void {
    if (line.startsWith(';')) this.comment(line);
    else if (/^G[0123] /.test(line)) this.move(line);
    else if (line.startsWith('G92')) this.e = parameter(line, 'E') ?? this.e;
    else if (line.startsWith('M83')) this.relative = true;
    else if (line.startsWith('M82')) this.relative = false;
    else if (this.started && PAUSE.test(line)) this.pauses.add(this.printedLayers());
  }

  finish(): Toolpath {
    this.endLayer();
    return {
      ends: this.ends.finish(),
      shapes: this.shapes.finish(),
      layerEnds: Uint32Array.from(this.layerEnds),
      // After the last layer there is nothing to wait for.
      pauses: [...this.pauses].filter((layer) => layer > 0 && layer < this.layerEnds.length),
      plate: this.plate,
    };
  }

  private comment(comment: string): void {
    const line = usual(comment);
    if (line.startsWith(';LAYER_CHANGE')) {
      this.endLayer();
      this.started = true;
    } else if (line.startsWith(';TYPE:')) {
      const type = line.slice(6);
      this.kind = OUTSIDE.test(type)
        ? KIND.outside
        : SUPPORT.test(type)
          ? KIND.support
          : KIND.inside;
    } else if (line.startsWith(';WIDTH:')) this.width = Number(line.slice(7));
    else if (line.startsWith(';HEIGHT:')) this.height = Number(line.slice(8));
    else if (line.startsWith('; printable_area = ')) {
      const corners = line
        .slice(19)
        .split(',')
        .map((corner) => corner.split('x').map(Number));
      const range = (axis: number): [number, number] => {
        const values = corners.map((corner) => corner[axis]);
        return [Math.min(...values), Math.max(...values)];
      };
      const plate = { x: range(0), y: range(1) };
      if ([plate.x, plate.y].every(([from, to]) => to > from)) this.plate = plate;
    }
  }

  private move(line: string): void {
    const x = parameter(line, 'X') ?? this.x;
    const y = parameter(line, 'Y') ?? this.y;
    this.z = parameter(line, 'Z') ?? this.z;
    const e = parameter(line, 'E');
    const extruded = e === undefined ? 0 : this.relative ? e : e - this.e;
    if (e !== undefined) this.e = this.relative ? this.e + e : e;

    if (this.started && extruded > 0 && (x !== this.x || y !== this.y)) {
      if (line[1] === '2' || line[1] === '3') this.arc(line, x, y);
      else this.add(this.x, this.y, x, y);
    }
    this.x = x;
    this.y = y;
  }

  private arc(line: string, x: number, y: number): void {
    const centerX = this.x + (parameter(line, 'I') ?? 0);
    const centerY = this.y + (parameter(line, 'J') ?? 0);
    const radius = Math.hypot(this.x - centerX, this.y - centerY);
    const from = Math.atan2(this.y - centerY, this.x - centerX);
    let sweep = Math.atan2(y - centerY, x - centerX) - from;
    const clockwise = line[1] === '2';
    if (clockwise && sweep >= 0) sweep -= 2 * Math.PI;
    if (!clockwise && sweep <= 0) sweep += 2 * Math.PI;
    const steps = Math.max(1, Math.ceil(Math.abs(sweep * radius) / ARC_STEP_MM));
    let [lastX, lastY] = [this.x, this.y];
    for (let step = 1; step <= steps; step++) {
      const angle = from + (sweep * step) / steps;
      const [nextX, nextY] =
        step === steps
          ? [x, y]
          : [centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle)];
      this.add(lastX, lastY, nextX, nextY);
      [lastX, lastY] = [nextX, nextY];
    }
  }

  private add(x1: number, y1: number, x2: number, y2: number): void {
    this.ends.push(x1, y1, x2, y2);
    this.shapes.push(this.z, this.width, this.height, this.kind);
  }

  private endLayer(): void {
    if (this.printedLayers() > this.layerEnds.length) this.layerEnds.push(this.ends.length / 4);
  }

  /** The layer that has lines but did not end yet counts too. */
  private printedLayers(): number {
    const open = this.ends.length / 4 > (this.layerEnds.at(-1) ?? 0);
    return this.layerEnds.length + (open ? 1 : 0);
  }
}

function usual(comment: string): string {
  const known = comment[1] === ' ' && BAMBU.find(([bambu]) => comment.startsWith(bambu));
  return known ? known[1] + comment.slice(known[0].length) : comment;
}

function parameter(line: string, letter: string): number | undefined {
  const end = line.indexOf(';');
  const at = line.indexOf(` ${letter}`);
  if (at === -1 || (end !== -1 && at > end)) return undefined;
  const value = Number.parseFloat(line.slice(at + 2, at + 16));
  return Number.isNaN(value) ? undefined : value;
}

/** The height that is reached after each layer. */
export function layerTops({ layerEnds, shapes }: Toolpath): number[] {
  return Array.from(layerEnds, (end) => Math.round(shapes[(end - 1) * 4] * 1000) / 1000);
}

/** How many layers are finished at a height. The server pauses after the same one. */
export function layersUpTo(tops: number[], height: number): number {
  const next = tops.findIndex((top) => top > height + 0.001);
  return next === -1 ? tops.length : next;
}
