/** Orca's build plates, and the filament setting that holds the bed temperature for each. */
const BED_TEMPERATURE_KEYS = {
  'Cool Plate': 'cool_plate_temp',
  'Engineering Plate': 'eng_plate_temp',
  'High Temp Plate': 'hot_plate_temp',
  'Textured PEI Plate': 'textured_plate_temp',
} as const;

export type Plate = keyof typeof BED_TEMPERATURE_KEYS;

export const PLATES = Object.keys(BED_TEMPERATURE_KEYS) as Plate[];

export function isPlate(value: string): value is Plate {
  return Object.hasOwn(BED_TEMPERATURE_KEYS, value);
}

export function bedTemperatureKey(plate: Plate): string {
  return BED_TEMPERATURE_KEYS[plate];
}
