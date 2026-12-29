import type { Check, CheckAnswers } from '../api/types';

export const ANSWERS: [keyof CheckAnswers, string][] = [
  ['loose', 'Part came off'],
  ['tangle', 'Loose strands'],
  ['blob', 'Lump at the nozzle'],
  ['visible', 'Part can be seen'],
];
const PROBLEMS = {
  loose: 'a part came off',
  tangle: 'loose strands',
  blob: 'a lump at the nozzle',
} as const;
/** Below this the model says that it sees too little. */
const HIDDEN = 0.3;

export type Verdict = { text: string; bad: boolean };

/** The answers in a few words. */
export function verdictOf({ answers, problem }: Check, sure: number): Verdict {
  if (!answers) return { text: problem ?? 'No answer', bad: true };
  const seen = Object.entries(PROBLEMS)
    .filter(([name]) => answers[name as keyof CheckAnswers] >= sure)
    .map(([, words]) => words);
  if (seen.length) return { text: `Looks like ${seen.join(' and ')}`, bad: true };
  if (answers.visible < HIDDEN) return { text: 'Cannot see the part well enough', bad: false };
  return { text: 'Nothing found', bad: false };
}
