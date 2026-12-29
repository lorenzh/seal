import { defaultProcess } from './default-process';

it('starts with 0.2 mm layers, whatever the vendor calls them', () => {
  expect(defaultProcess(['0.12mm Fine @X', '0.20mm Strength @X', '0.20mm Standard @X'])).toBe(
    '0.20mm Standard @X',
  );
  expect(defaultProcess(['0.15mm SPEED @MK4S 0.4', '0.20mm SPEED @MK4S 0.4'])).toBe(
    '0.20mm SPEED @MK4S 0.4',
  );
  expect(defaultProcess(['High speed - 0.10mm', 'High speed - 0.20mm'])).toBe(
    'High speed - 0.20mm',
  );
  expect(defaultProcess(['cubicon default'])).toBe('cubicon default');
  expect(defaultProcess([])).toBeUndefined();
});
