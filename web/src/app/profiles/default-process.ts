/** The process to start with. Most vendors have one called `0.20mm Standard`, but not all. */
export function defaultProcess(names: string[]): string | undefined {
  return (
    names.find((name) => name.startsWith('0.20mm Standard')) ??
    names.find((name) => /\b0\.20?\s?mm/i.test(name)) ??
    names[0]
  );
}
