import type { JobSettings, SettingValue } from '../api/types';
import { asText, settingName } from '../profiles/settings';

type Settings = Record<string, SettingValue>;

/** The fillings that people choose between. An agent can set any other that Orca knows. */
export const INFILLS: Record<string, string> = {
  grid: 'Grid',
  gyroid: 'Gyroid',
  cubic: 'Cubic',
  adaptivecubic: 'Adaptive cubic',
  honeycomb: 'Honeycomb',
  triangles: 'Triangles',
  crosshatch: 'Cross hatch',
  lightning: 'Lightning',
  concentric: 'Concentric',
};

export const SUPPORTS = { off: 'Off', normal: 'Normal', tree: 'Tree' } as const;
export type Support = keyof typeof SUPPORTS;

export function infillName(pattern: string): string {
  return INFILLS[pattern] ?? settingName(pattern);
}

/** The value as text. Empty when these settings leave it to the profile. */
export function textOf(settings: Settings, key: string): string {
  return asText(settings[key]);
}

/** Undefined when these settings leave it to the profile. */
export function supportOf(settings: Settings): Support | undefined {
  const enabled = textOf(settings, 'enable_support');
  if (enabled === '') return undefined;
  if (enabled !== '1') return 'off';
  return textOf(settings, 'support_type').startsWith('tree') ? 'tree' : 'normal';
}

/** The settings with another value. Without a value the profile decides again. */
export function withSetting(settings: Settings, key: string, value: string): Settings {
  const { [key]: _, ...others } = settings;
  return value === '' ? others : { ...others, [key]: value };
}

export function withSupport(settings: Settings, support: Support | ''): Settings {
  const off = withSetting(settings, 'support_type', '');
  if (support === '') return withSetting(off, 'enable_support', '');
  if (support === 'off') return withSetting(off, 'enable_support', '0');
  return { ...off, enable_support: '1', support_type: `${support}(auto)` };
}

/** What only an agent sets, because the page has no field for it. */
export function otherSettings(settings: Settings): [string, SettingValue][] {
  const known = ['sparse_infill_pattern', 'sparse_infill_density', 'enable_support'];
  if (supportOf(settings)) known.push('support_type');
  return Object.entries(settings).filter(([key]) => !known.includes(key));
}

/** Only what differs from the profile, the way the server keeps it. */
export function tidy({ settings = {}, speed = 100, pauses = [] }: JobSettings): JobSettings {
  return {
    ...(Object.keys(settings).length > 0 && { settings }),
    ...(speed !== 100 && { speed }),
    ...(pauses.length > 0 && { pauses: [...pauses].sort((a, b) => a - b) }),
  };
}

export function sameSettings(a: JobSettings, b: JobSettings): boolean {
  const text = (settings: JobSettings) => {
    const { settings: values = {}, speed, pauses } = tidy(settings);
    const entries = Object.entries(values).map(([key, value]) => [key, asText(value)]);
    return JSON.stringify([entries.sort(([x], [y]) => (x < y ? -1 : 1)), speed, pauses]);
  };
  return text(a) === text(b);
}

/** In a few words, without the pauses. Empty when everything is like the profile. */
export function describeSettings({ settings = {}, speed }: JobSettings): string {
  const pattern = textOf(settings, 'sparse_infill_pattern');
  const density = textOf(settings, 'sparse_infill_density').replace('%', '\u00a0%');
  const support = supportOf(settings);
  const infill = [pattern && infillName(pattern), density].filter(Boolean).join(' ');
  const words = [
    infill && `${infill}${pattern ? '' : ' infill'}`,
    support && { off: 'no support', normal: 'normal support', tree: 'tree support' }[support],
    speed !== undefined && speed !== 100 && `speed ${speed}\u00a0%`,
    ...otherSettings(settings).map(([key, value]) => `${settingName(key)} ${asText(value)}`),
  ].filter(Boolean);
  const text = words.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function millimeters(height: number): string {
  return `${Math.round(height * 1000) / 1000}\u00a0mm`;
}

/** Like "8 mm" or "3 and 8 mm". */
export function pauseText(pauses: number[]): string {
  return pauses.map(millimeters).join(', ');
}
