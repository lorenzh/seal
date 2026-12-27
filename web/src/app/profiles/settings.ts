import type { SettingValue } from '../api/types';

/** Names for the settings people change most. The others show Orca's own key, made readable. */
const NAMES: Record<string, string> = {
  filament_density: 'Density',
  filament_flow_ratio: 'Flow',
  filament_max_volumetric_speed: 'Fastest flow',
  filament_type: 'Material',
  filament_vendor: 'Vendor',
  hot_plate_temp: 'Bed, High Temp Plate',
  hot_plate_temp_initial_layer: 'Bed, High Temp Plate, first layer',
  textured_plate_temp: 'Bed, Textured PEI Plate',
  textured_plate_temp_initial_layer: 'Bed, Textured PEI Plate, first layer',
  cool_plate_temp: 'Bed, Cool Plate',
  cool_plate_temp_initial_layer: 'Bed, Cool Plate, first layer',
  nozzle_temperature: 'Nozzle',
  nozzle_temperature_initial_layer: 'Nozzle, first layer',
  nozzle_temperature_range_high: 'Nozzle, highest',
  nozzle_temperature_range_low: 'Nozzle, lowest',
};
const UNITS: [RegExp, string][] = [
  [/_temp(erature)?(_|$)/, '°C'],
  [/^filament_density$/, 'g/cm³'],
  [/^filament_max_volumetric_speed$/, 'mm³/s'],
];

export function settingName(key: string): string {
  const words = key.replaceAll('_', ' ');
  return NAMES[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

export function settingUnit(key: string): string {
  return UNITS.find(([pattern]) => pattern.test(key))?.[1] ?? '';
}

/** Orca keeps most values in lists, one entry per nozzle. Several entries or lines need more than a field. */
export function editable(value: SettingValue): boolean {
  const entries = [value].flat();
  return entries.length === 1 && !entries[0].includes('\n');
}

export function asText(value: SettingValue | undefined): string {
  return value === undefined ? '' : [value].flat().join(', ');
}

/** Puts an edited text back into the form the value had. */
export function asValue(text: string, like: SettingValue | undefined): SettingValue {
  return Array.isArray(like) ? [text.trim()] : text.trim();
}
