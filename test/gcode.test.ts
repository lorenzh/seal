import { expect, test } from 'bun:test';
import { numberSetting, readSettings } from '../src/orca/gcode.ts';

const GCODE = `; layer_height = 9
G1 X1
; CONFIG_BLOCK_START
; layer_height = 0.2
; nozzle_temperature = 230,240
; filament_type = PETG
; print_extruder_id =
; CONFIG_BLOCK_END
`;

test('reads settings from the config block only', () => {
  const settings = readSettings(GCODE);
  expect(numberSetting(settings, 'layer_height')).toBe(0.2);
  expect(numberSetting(settings, 'nozzle_temperature')).toBe(230);
});

test('refuses a missing or non-numeric value instead of guessing', () => {
  const settings = readSettings(GCODE);
  expect(() => numberSetting(settings, 'hot_plate_temp')).toThrow('hot_plate_temp');
  expect(() => numberSetting(settings, 'filament_type')).toThrow('filament_type');
  expect(() => readSettings('G1 X1')).toThrow('config block');
});
