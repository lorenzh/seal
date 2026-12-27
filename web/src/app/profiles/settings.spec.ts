import { asText, asValue, editable, settingName } from './settings';

it('writes an edited value back in the form Orca uses', () => {
  expect(asText(['220'])).toBe('220');
  expect(asValue(' 215 ', ['220'])).toEqual(['215']);
  expect(asValue('15%', '20%')).toBe('15%');
});

it('offers a field only for a single short value', () => {
  expect(editable(['220'])).toBe(true);
  expect(editable(['0', '1'])).toBe(false);
  expect(editable('G28\nG1 X0')).toBe(false);
});

it('names settings it does not know after their key', () => {
  expect(settingName('sparse_infill_density')).toBe('Sparse infill density');
});
