import type { Check, CheckAnswers, CheckedPrint, Checks, Sure } from '../api/types';

export const ANSWERS: [keyof CheckAnswers, string][] = [
  ['loose', 'Part came off'],
  ['tangle', 'Loose strands'],
  ['strand', 'Strand sticks up'],
  ['blob', 'Lump at the nozzle'],
  ['visible', 'Part can be seen'],
];
const PROBLEMS = {
  loose: 'a part came off',
  tangle: 'loose strands',
  strand: 'a strand that sticks up',
  blob: 'a lump at the nozzle',
} as const;
/** Below this the model says that it sees too little. */
const HIDDEN = 0.3;

export type Verdict = { text: string; bad: boolean };

/** Whether an answer counts as a problem. Before the limits are loaded, none does. */
export function isYes(
  answers: Partial<CheckAnswers>,
  name: keyof CheckAnswers,
  sure?: Sure,
): boolean {
  return name !== 'visible' && (answers[name] ?? 0) >= (sure?.[name] ?? Infinity);
}

/** The answers in a few words. */
export function verdictOf(
  { answers, problem }: Pick<Check, 'answers' | 'problem'>,
  sure: Sure | undefined,
): Verdict {
  if (!answers) return { text: problem ?? 'No answer', bad: true };
  const seen = Object.entries(PROBLEMS)
    .filter(([name]) => isYes(answers, name as keyof CheckAnswers, sure))
    .map(([, words]) => words);
  if (seen.length) return { text: `Looks like ${seen.join(' and ')}`, bad: true };
  if ((answers.visible ?? 1) < HIDDEN)
    return { text: 'Cannot see the part well enough', bad: false };
  return { text: 'Nothing found', bad: false };
}

/**
 * The photos of a check, by the camera they are from, with the numbers of the photos. There is no name when
 * nobody has to tell cameras apart.
 */
export function byCamera(
  { cameras, photos }: Pick<Check, 'cameras' | 'photos'>,
  sure: Sure | undefined,
): (Verdict & { name: string; numbers: number[] })[] {
  let next = 0;
  const numbers = (count: number) => Array.from({ length: count }, () => next++);
  if (!cameras || (cameras.length === 1 && !cameras[0]?.own)) {
    return [{ name: '', text: '', bad: false, numbers: numbers(photos) }];
  }
  return cameras.map((camera) => ({
    ...{ name: camera.name, numbers: numbers(camera.photos) },
    ...verdictOf(camera, sure),
  }));
}

/** What it answered about each photo, in percent. Nothing for checks from before each photo was asked about. */
export function perPhoto(raw: unknown, name: keyof CheckAnswers): number[] {
  type Raw = { photos?: { answers?: Partial<Record<string, { noul?: number }>> }[] } | null;
  const values = (raw as Raw)?.photos?.map(({ answers }) => answers?.[name]?.noul) ?? [];
  return values.filter((value) => value !== undefined).map((value) => Math.round(value * 100));
}

/** All checks of a print in one line. */
export function resultOf({
  checks,
  found,
  failed,
}: Pick<CheckedPrint, 'checks' | 'found' | 'failed'>): Verdict {
  const all = checks === 1 ? '1 check' : `${checks} checks`;
  if (found) return { text: `${all}, ${found} with a possible problem`, bad: true };
  if (failed === checks) return { text: `${all}, none with an answer`, bad: true };
  const without = failed ? `, ${failed} without an answer` : '';
  return { text: `${all}, nothing found${without}`, bad: false };
}

/** Whether a file on a printer was made from this job, see `core/prints.ts`. */
export function isFileOf(file: string, jobId: string): boolean {
  return file.endsWith(`-${jobId.slice(-8)}.gcode`);
}

/** What the ratings say so far. Nothing before there is one. */
export function scoreText(score: Checks['score'] | undefined): string[] {
  if (!score) return [];
  const { problems, noticed, fine, falseAlarms } = score;
  const all = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;
  return [
    ...(problems ? [`Noticed ${noticed} of ${all(problems, 'problem', 'problems')}.`] : []),
    ...(fine
      ? [
          `${all(falseAlarms, 'false alarm', 'false alarms')} on ${all(fine, 'fine check', 'fine checks')}.`,
        ]
      : []),
  ];
}
