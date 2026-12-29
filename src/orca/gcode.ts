/** Reads the settings Orca really used, from the config block at the end of its G-code. */
export function readSettings(gcode: string): Map<string, string> {
  const start = gcode.indexOf('; CONFIG_BLOCK_START');
  if (start === -1) throw new Error('The G-code has no Orca config block');

  const settings = new Map<string, string>();
  for (const line of gcode.slice(start).split('\n')) {
    const match = /^; (\S+) = (.*)$/.exec(line);
    if (match?.[1]) settings.set(match[1], (match[2] ?? '').trim());
  }
  return settings;
}

/** Orca writes a text of several lines into one line of the config block. */
export function textSetting(settings: Map<string, string>, key: string): string {
  return (settings.get(key) ?? '').replace(/\\(.)/g, (_, letter: string) =>
    letter === 'n' ? '\n' : letter === 'r' ? '' : letter,
  );
}

/** Reads a number. A list, one value per filament, gives its first entry. */
export function numberSetting(settings: Map<string, string>, key: string): number {
  const raw = settings.get(key)?.split(',')[0];
  const value = raw ? Number(raw) : Number.NaN;
  if (Number.isNaN(value)) throw new Error(`The G-code has no usable value for ${key}`);
  return value;
}

/** The package for Bambu Lab printers, next to the G-code that is in it. */
export function bambuPackage(gcodeFile: string): string {
  return `${gcodeFile}.3mf`;
}
