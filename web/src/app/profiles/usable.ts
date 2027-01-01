import type { ProfileList } from '../api/types';

/** The names to choose from. One with a problem shows on the page of the profiles only. */
export function usableNames({ profiles }: ProfileList): string[] {
  return profiles.filter(({ problem }) => !problem).map(({ name }) => name);
}
