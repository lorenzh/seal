import type { PrinterStatus } from '../api/types';

export const STATES: Record<PrinterStatus['state'], string> = {
  idle: 'Ready',
  printing: 'Printing',
  finished: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
  paused: 'Paused',
  busy: 'Busy',
  unknown: 'Unknown state',
};

/** Whether it heats up to go on with a print after a pause. It must not be stopped until it prints. */
export function goesOn({ state, file, progressPercent, nozzle }: PrinterStatus): boolean {
  return state === 'busy' && !!file && progressPercent < 100 && nozzle.target > 0;
}
