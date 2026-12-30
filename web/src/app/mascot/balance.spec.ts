import { LENGTH, poseAt, SWAP, spin } from './balance';

const REST = poseAt('rest', 0, 1);

it('starts and ends every act in the pose it rests in', () => {
  for (const act of ['sway', 'throw'] as const) {
    for (const time of [0, LENGTH[act] - 1e-6, LENGTH[act], 99]) {
      const pose = poseAt(act, time, 1);
      expect(pose.spool.x).toBeCloseTo(REST.spool.x, 2);
      expect(pose.spool.y).toBeCloseTo(REST.spool.y, 2);
      expect(pose.body).toBeCloseTo(1, 4);
    }
    expect(spin(act, LENGTH[act])).toBe(0);
  }
});

it('keeps the spool on the nose, except when it throws it', () => {
  const highest = (act: 'turn' | 'sway' | 'throw') =>
    Math.min(...Array.from({ length: 80 }, (_, i) => poseAt(act, i / 20, 1).spool.y));
  expect(highest('turn')).toBeGreaterThan(REST.spool.y - 5);
  expect(highest('sway')).toBeGreaterThan(REST.spool.y - 5);
  expect(highest('throw')).toBeCloseTo(REST.spool.y - 250, 0);
  expect(poseAt('throw', SWAP, 1).spool.y).toBeCloseTo(REST.spool.y - 250, 0);
});
