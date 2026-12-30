import type { Check, CheckAnswers, Checks } from '../api/types';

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

/** The answers in a few words. */
export function verdictOf(
  { answers, problem }: Pick<Check, 'answers' | 'problem'>,
  sure: number,
): Verdict {
  if (!answers) return { text: problem ?? 'No answer', bad: true };
  const seen = Object.entries(PROBLEMS)
    .filter(([name]) => (answers[name as keyof CheckAnswers] ?? 0) >= sure)
    .map(([, words]) => words);
  if (seen.length) return { text: `Looks like ${seen.join(' and ')}`, bad: true };
  if ((answers.visible ?? 1) < HIDDEN)
    return { text: 'Cannot see the part well enough', bad: false };
  return { text: 'Nothing found', bad: false };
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
