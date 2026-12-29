import { GcodeReader, KIND, layersUpTo, layerTops } from './gcode';

function read(gcode: string) {
  const reader = new GcodeReader();
  for (const line of gcode.trim().split('\n')) reader.line(line.trim());
  return reader.finish();
}

describe('GcodeReader', () => {
  it('keeps printed lines and where each layer ends', () => {
    const toolpath = read(`
      M83
      G1 X50 Y0 E9 ; cleans the nozzle
      ;LAYER_CHANGE
      ;TYPE:Outer wall
      ;WIDTH:0.5
      ;HEIGHT:0.25
      G1 X0 Y0 Z.25 F600
      G1 X10 Y0 E.5
      G1 X10 Y5 E.25
      G1 E-.8 ; retract
      ;LAYER_CHANGE
      ;TYPE:Sparse infill
      G1 Z.5
      G1 X0 Y5 E.5
      ; printable_area = 0x0,300x0,300x250,0x250
    `);
    expect([...toolpath.ends]).toEqual([0, 0, 10, 0, 10, 0, 10, 5, 10, 5, 0, 5]);
    expect([...toolpath.shapes]).toEqual([
      ...[0.25, 0.5, 0.25, KIND.outside],
      ...[0.25, 0.5, 0.25, KIND.outside],
      ...[0.5, 0.5, 0.25, KIND.inside],
    ]);
    expect([...toolpath.layerEnds]).toEqual([2, 3]);
    expect(toolpath.plate).toEqual({ x: [0, 300], y: [0, 250] });
  });

  it('reads the comments for Bambu Lab printers and a plate around 0', () => {
    const toolpath = read(`
      ; printable_area = -90x-90,90x-90,90x90,-90x90
      M83
      ; CHANGE_LAYER
      ; Z_HEIGHT: 0.2
      ; LAYER_HEIGHT: 0.2
      ; FEATURE: Outer wall
      ; LINE_WIDTH: 0.5
      G1 Z.2
      G1 X10 E1
      M400 U1
      ; CHANGE_LAYER
      ; FEATURE: Support
      G1 X0 E1
    `);
    expect([...toolpath.shapes].map((n) => Math.round(n * 10) / 10)).toEqual([
      ...[0.2, 0.5, 0.2, KIND.outside],
      ...[0.2, 0.5, 0.2, KIND.support],
    ]);
    expect(toolpath).toMatchObject({ pauses: [1], plate: { x: [-90, 90], y: [-90, 90] } });
  });

  it('understands absolute extrusion', () => {
    const { ends } = read(`
      M82
      ;LAYER_CHANGE
      G92 E0
      G1 X10 E1
      G1 X20 E1
      G1 X30 E.5
      G1 X40 E1
    `);
    expect([...ends]).toEqual([0, 0, 10, 0, 30, 0, 40, 0]);
  });

  it.each([
    ['G2', 5],
    ['G3', -5],
  ])('follows the arc of %s on the right side', (command, top) => {
    const { ends } = read(`
      M83
      ;LAYER_CHANGE
      ${command} X10 Y0 I5 J0 E1
    `);
    const ys = [...ends].filter((_, i) => i % 4 === 3);
    expect(top > 0 ? Math.max(...ys) : Math.min(...ys)).toBeCloseTo(top, 1);
    expect([...ends].slice(-2)).toEqual([10, 0]);
  });

  it('finds pauses between and inside layer changes, and only while it prints', () => {
    const layer = (z: number, more = '') => `;LAYER_CHANGE\n${more}\nG1 Z${z}\nG1 X${z} E1\n`;
    const toolpath = read(
      `M83\nPAUSE\n${layer(0.2)}${layer(0.4)}PAUSE\n${layer(0.6)}${layer(0.8, 'M600')}M0\n; PAUSE`,
    );
    expect(toolpath.pauses).toEqual([2, 3]);
    const tops = layerTops(toolpath);
    expect(tops).toEqual([0.2, 0.4, 0.6, 0.8]);
    expect([0.1, 0.2, 0.5, 0.6, 9].map((height) => layersUpTo(tops, height))).toEqual([
      ...[0, 1, 2, 3, 4],
    ]);
  });
});
