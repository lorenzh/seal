import { expect, test } from 'bun:test';
import { printerCondition } from '../scripts/printer-condition.ts';
import { buildSpace } from '../src/orca/system-profiles.ts';

test('reads how large a printer is, also with a round plate or one that begins elsewhere', () => {
  expect(buildSpace(['0x0', '220x0', '220x220', '0x220'], '245')).toEqual({
    ...{ x: [0, 220], y: [0, 220], height: 245 },
  });
  expect(buildSpace('-2x-1.5,250x-1.5,250x210,-2x210', ['220'])).toEqual({
    ...{ x: [-2, 250], y: [-1.5, 210], height: 220 },
  });
  expect(buildSpace(['130x0', '-1.2e-14x130', '-130x3e-14', '0x-130'], '300')).toEqual({
    ...{ x: [-130, 130], y: [-130, 130], height: 300 },
  });
  const unknown: [unknown, unknown][] = [
    [undefined, '220'],
    [['0x0', 'ax1', '2x2'], '220'],
    [['0x0', '1x0', '1x1'], undefined],
  ];
  for (const [area, height] of unknown) expect(buildSpace(area, height)).toBeUndefined();
});

test('reads the conditions for printers in the profiles of Prusa', () => {
  const machine: Record<string, unknown> = {
    ...{ printer_model: 'MK4S', nozzle_diameter: ['0.4'], nozzle_high_flow: ['1'] },
    printer_notes: 'line\nPRINTER_MODEL_MK4S',
  };
  const fits = (condition: string) => printerCondition(condition)((setting) => machine[setting]);
  expect(fits('printer_model=~/MK4S/')).toBe(true);
  expect(fits('printer_notes=~/.*PRINTER_MODEL_MK4S.*/ and nozzle_diameter[0]==0.4')).toBe(true);
  expect(fits('printer_notes=~/PRINTER_MODEL_MK4S/')).toBe(false);
  expect(fits('nozzle_diameter[0]==0.6')).toBe(false);
  expect(fits('printer_notes!~/.*MINI.*/ and nozzle_high_flow[0]')).toBe(true);
  expect(fits('missing=~/x/')).toBe(false);
  for (const condition of ['a==1 or b==2', 'nozzle_diameter[0]>0.4', 'not a']) {
    expect(() => printerCondition(condition)).toThrow('is not known');
  }
});
