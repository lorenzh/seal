/** On a phone, pages that belong together share one place in the navigation. */
export const SECTIONS = {
  parts: { name: 'Parts', icon: 'lucideBox', pages: ['jobs', 'files'] },
  printers: { name: 'Printers', icon: 'printer3d', pages: ['printer'] },
  material: { name: 'Material', icon: 'lucideDisc3', pages: ['spools', 'profiles'] },
} as const;

export type SectionName = keyof typeof SECTIONS;

export const PAGE_NAMES = {
  jobs: 'Jobs',
  files: 'Files',
  printer: 'Printers',
  spools: 'Spools',
  profiles: 'Profiles',
} as const;

/** The first part of an address, like "jobs" for "/jobs/new?model=1". */
export function pageOf(url: string): string {
  return /^\/?([^/?#]*)/.exec(url)?.[1] ?? '';
}
