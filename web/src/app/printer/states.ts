import type { PrinterStatus } from '../api/types';

export const STATES: Record<PrinterStatus['state'], string> = {
  idle: 'Ready',
  printing: 'Printing',
  finished: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
  paused: 'Paused',
  unknown: 'Unknown state',
};
