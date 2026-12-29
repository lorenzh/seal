import {
  describeSettings,
  otherSettings,
  sameSettings,
  supportOf,
  tidy,
  withSetting,
  withSupport,
} from './job-settings';

it('turns the support choice into settings and back', () => {
  for (const support of ['off', 'normal', 'tree'] as const) {
    expect(supportOf(withSupport({ wall_loops: '3' }, support))).toBe(support);
  }
  const tree = withSupport({ wall_loops: '3' }, 'tree');
  expect(tree).toEqual({ wall_loops: '3', enable_support: '1', support_type: 'tree(auto)' });
  expect(withSupport(tree, '')).toEqual({ wall_loops: '3' });
  expect(withSetting(tree, 'wall_loops', '')).toEqual(withSupport({}, 'tree'));
});

it('compares what the server would get', () => {
  expect(sameSettings({}, { settings: {}, speed: 100, pauses: [] })).toBe(true);
  expect(sameSettings({ pauses: [8, 2] }, { pauses: [2, 8] })).toBe(true);
  const [a, b] = [{ settings: { x: '1', y: ['2'] } }, { settings: { y: '2', x: '1' } }];
  expect(sameSettings(a, b)).toBe(true);
  expect(sameSettings(a, { settings: { x: '1' } })).toBe(false);
  expect(sameSettings({}, { speed: 90 })).toBe(false);
  expect(tidy({ speed: 100, pauses: [] })).toEqual({});
});

it('describes the differences and shows what has no field', () => {
  expect(describeSettings({ pauses: [8] })).toBe('');
  const settings = {
    ...withSupport({ sparse_infill_pattern: 'gyroid', sparse_infill_density: '20%' }, 'tree'),
    wall_loops: '4',
  };
  expect(describeSettings({ settings, speed: 80 })).toBe(
    'Gyroid 20\u00a0%, tree support, speed 80\u00a0%, Wall loops 4',
  );
  expect(describeSettings({ settings: { sparse_infill_density: '5%' } })).toBe('5\u00a0% infill');
  expect(otherSettings(settings)).toEqual([['wall_loops', '4']]);
  expect(otherSettings({ support_type: 'tree(auto)' })).toHaveLength(1);
});
