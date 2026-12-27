import type { CalibrationTest, Scale } from '../api/types';

/** What the value of each test is called, with its unit. */
export function valueText(test: CalibrationTest, value: number): string {
  return test === 'temperature' ? `${value} °C` : String(value);
}

export function valueAtHeight(scale: Extract<Scale, { kind: 'height' }>, millimeters: number) {
  return Number((scale.start + scale.perMillimeter * millimeters).toFixed(4));
}

export function heightOf(scale: Extract<Scale, { kind: 'height' }>, value: number): number {
  return Number(((value - scale.start) / scale.perMillimeter).toFixed(1));
}
