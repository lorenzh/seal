import type { Job, Jobs } from './jobs.ts';
import type { Spools } from './spools.ts';

const LOOK_BACK = 1000;

export type JobEntry = {
  id: string;
  createdAt: string;
  modelName: string;
  status: Job['status'];
  request: Job['request'];
  calibration?: true;
  printSeconds?: number;
  filamentGrams?: number;
  error?: string;
  /** When it was started on a printer, the newest first, and with which spool. */
  prints: { startedAt: string; spoolId: string; spool: string }[];
};

/** The jobs in short, the newest first, with what was printed of them. For someone who was not there. */
export async function listJobs(
  { jobs, spools }: { jobs: Jobs; spools: Spools },
  { search = '', limit }: { search?: string; limit: number },
): Promise<{ total: number; jobs: JobEntry[] }> {
  const prints = (await spools.list())
    .flatMap(({ id, name, prints }) =>
      prints.map(({ jobId, startedAt }) => ({ jobId, startedAt, spoolId: id, spool: name })),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const wanted = search.toLowerCase();
  const found = (await jobs.list(LOOK_BACK)).filter(({ modelName }) =>
    modelName.toLowerCase().includes(wanted),
  );
  return {
    total: found.length,
    jobs: found.slice(0, limit).map((job) => ({
      ...{ id: job.id, createdAt: job.createdAt, modelName: job.modelName, status: job.status },
      request: job.request,
      ...(job.setup && { calibration: true as const }),
      ...(job.status === 'done' && {
        printSeconds: job.result.printSeconds,
        filamentGrams: job.result.filamentGrams,
      }),
      ...(job.status === 'failed' && { error: job.error }),
      prints: prints.filter(({ jobId }) => jobId === job.id).map(({ jobId: _, ...print }) => print),
    })),
  };
}
