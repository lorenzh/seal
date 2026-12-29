export function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}

export function grams(value: number): string {
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} g`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function clock(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function day(date: string): string {
  return new Date(date).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function temperatures({
  firstLayer,
  otherLayers,
}: {
  firstLayer: number;
  otherLayers: number;
}): string {
  return firstLayer === otherLayers ? `${firstLayer} °C` : `${firstLayer}, then ${otherLayers} °C`;
}

/** "CR-PLA @Ender-3 V3 KE-all" is long, and everything after the @ is about the printer. */
export function shortName(profile: string): string {
  return profile.split(' @')[0] ?? profile;
}

/** Files on the printer end with a part of the job id, see `core/prints.ts`. */
export function modelTitle(fileName: string): string {
  return fileName.replace(/(\.stl|(-[0-9a-f]{8})?\.gcode)$/i, '');
}

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
