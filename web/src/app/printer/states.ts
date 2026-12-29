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

/** What is wrong with a printer, in words. */
export function problemOf({ problem, errorCode }: PrinterStatus): string | undefined {
  return problem ?? (errorCode ? `error ${errorCode}` : undefined);
}

/** Whether it heats up to go on with a print after a pause. It must not be stopped until it prints. */
export function goesOn({ state, file, progressPercent, nozzle }: PrinterStatus): boolean {
  return state === 'busy' && !!file && progressPercent < 100 && nozzle.target > 0;
}
