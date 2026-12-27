import { GcodeReader, KIND } from './gcode';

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
    expect(toolpath.bed).toEqual({ width: 300, depth: 250 });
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
});
