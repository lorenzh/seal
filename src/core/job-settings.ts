import type { SettingValue } from '../orca/cli.ts';
import { RequestError } from './request-error.ts';

/** What one job does differently from its profiles, which stay as they are. */
export type JobSettings = {
  /** Orca's process settings, like `sparse_infill_pattern`. They win over `speed`. */
  settings?: Record<string, SettingValue>;
  /** Percent of the speeds in the process profile. */
  speed?: number;
  /** Heights in millimeters where the printer waits until someone resumes the print. */
  pauses?: number[];
};

export const [SLOWEST, FASTEST] = [10, 200];
export const MOST_PAUSES = 20;

/** Not the first layer, bridges, overhangs and travel: they have their speed for a reason. */
const SPEEDS = [
  ...['outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'internal_solid_infill_speed'],
  ...['top_surface_speed', 'gap_infill_speed', 'support_speed', 'support_interface_speed'],
];

/** Checks what does not need Orca, and leaves out what changes nothing. */
export function jobSettings({ settings = {}, speed = 100, pauses = [] }: JobSettings): JobSettings {
  if (!(speed >= SLOWEST && speed <= FASTEST)) {
    throw new RequestError(`The speed goes from ${SLOWEST} to ${FASTEST} percent`);
  }
  if (!pauses.every((height) => Number.isFinite(height) && height > 0)) {
    throw new RequestError('A pause needs a height above 0 mm');
  }
  const heights = [...new Set(pauses)].sort((a, b) => a - b);
  if (heights.length > MOST_PAUSES) {
    throw new RequestError(`A print has at most ${MOST_PAUSES} pauses`);
  }
  return {
    ...(Object.keys(settings).length > 0 && { settings }),
    ...(speed !== 100 && { speed }),
    ...(heights.length > 0 && { pauses: heights }),
  };
}

/** The speeds of a process profile at another pace. A share of another speed follows by itself. */
export function atSpeed(
  profile: Record<string, SettingValue>,
  percent: number,
): Record<string, SettingValue> {
  const scaled = (value: string) =>
    /^[\d.]+$/.test(value) ? String(Math.round(Number(value) * percent) / 100) : value;
  return Object.fromEntries(
    SPEEDS.flatMap((key) => {
      const value = profile[key];
      if (value === undefined) return [];
      return [[key, Array.isArray(value) ? value.map(scaled) : scaled(value)]];
    }),
  );
}

/** For the question before a print, one line for each kind of difference. */
export function describeSettings({ settings = {}, speed }: JobSettings): string[] {
  const changes = Object.entries(settings).map(
    ([key, value]) => `${key.replaceAll('_', ' ')} ${[value].flat().join(', ')}`,
  );
  if (speed !== undefined) changes.unshift(`speed ${speed} %`);
  return changes.length > 0 ? [`Only for this print: ${changes.join('; ')}.`] : [];
}
