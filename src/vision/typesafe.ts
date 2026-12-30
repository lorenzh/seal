import { z } from 'zod';
import { viewsOf } from './photo.ts';

/**
 * Asks Jev by TypeSafe AI about photos of a print. https://docs.typesafe.ai/api/system-one describes the
 * request. The only code that talks to them. Their support for images is not finished, so a request
 * needs a header that says we know.
 */

const ADDRESS = 'https://api.typesafe.ai/v1/systemone';
/** An exact version, so that the answers do not change on their own. */
const MODEL = 'jev-1.16.0';
const TIMEOUT_MS = 45_000;

/** Each one is a single thing to see, and a high answer means yes. The words are the ones that were measured. */
export const QUESTIONS = {
  loose:
    'Did a printed part, or a piece of one, come loose from the build plate, so that it lifts off, lies on top of something or is dragged along by the print head?',
  tangle:
    'Is there a tangle of loose filament strands on the build plate, in the air or around the print head, like spaghetti?',
  strand:
    'Does a single strand of filament or a piece of plastic stick up from the build plate or from a printed part, or form a loop or a curl above it?',
  blob: 'Is there a lump of melted plastic stuck to the nozzle or to the underside of the print head?',
  visible:
    'Can the part that is being printed be seen well enough to judge it in at least one photo?',
} as const;
export type Question = keyof typeof QUESTIONS;

/**
 * What a yes and a no mean, where the question alone is not enough. Fine strings between two parts are
 * strands too, but nobody has to do something about them. See docs/monitoring.md for how it was measured.
 */
const CRITERIA: Partial<Record<Question, { true: string; false: string }>> = {
  loose: {
    true: 'A part crosses or covers another part, is tilted out of the plane of the plate, broken in pieces, hangs over the edge or on the print head. Or a gap or a shadow shows under a part that should lie flat, or a corner curls up.',
    false:
      'All parts lie flat on the plate. They may lie at any angle to its edge and to each other, and have any shape. The same parts at another place in the next photo are fine when all of them moved together with the plate. Free space is around every part.',
  },
  strand: {
    true: 'A strand stands up from the plate or a part, or forms a loop or an arch above it, clearly higher than the printed parts next to it. Or several strands lie or hang in a pile.',
    false:
      'No strand, or only fine strings that run low between neighbouring parts, short stubs on a part, and flat leftovers or crumbs on the plate.',
  },
};

/** Where the camera is. The first one is true for a camera in the printer, and was measured with the KE. */
const CAMERA = {
  printer:
    'The camera sits at the front, close to the build plate. Its pictures are often grey, dark or blurred, because the plate moves.',
  own: 'The camera stands or hangs somewhere around the printer, so the build plate can be anywhere in the picture and seen from any side. Pictures can be dark or blurred, because the plate or the print head moves.',
};

const NOTES = [
  'A healthy first layer looks like thin flat lines or patches on the dark plate.',
  'Small specks, scratches and the printed warning label on the plate are normal.',
  'Each photo comes as an overview and as two close-ups of its left and right half. The close-ups are enlarged and brightened, so noise and scratches look stronger there.',
  'The print head hides a part of the plate. Its fan and its cables are normal.',
];

const reply = z.object({
  model: z.string(),
  answers: z.record(z.string(), z.object({ noul: z.number().min(0).max(1) })),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
});

export type Judgement = {
  model: string;
  /** How sure it is of a yes, from 0 to 1. */
  answers: Record<Question, number>;
  tokens: number;
  /** What it answered about each photo, word for word. */
  raw: { photos: unknown[] };
};

/** The question was not answered. The message is for the owner. */
export class VisionError extends Error {
  override name = 'VisionError';
}

/**
 * `photos` are JPEGs of one print, taken shortly after each other. Each one is a question of its own. Together
 * one odd photo raised the answer, and nobody saw which one.
 */
export async function judge(
  photos: Uint8Array[],
  about: string,
  key: string,
  /** Whether they come from a camera that is not a part of the printer. */
  ownCamera = false,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Judgement> {
  const [first, ...others] = await Promise.all(
    photos.map((photo) => ask(photo, about, key, ownCamera, send)),
  );
  if (!first) throw new VisionError('There is no photo to ask about');
  const all = [first, ...others];
  const names = Object.keys(QUESTIONS) as Question[];
  return {
    model: first.model,
    answers: Object.fromEntries(
      names.map((name) => [
        name,
        combine(
          name,
          all.map(({ answers }) => answers[name]),
        ),
      ]),
    ) as Judgement['answers'],
    tokens: all.reduce((sum, { tokens }) => sum + tokens, 0),
    raw: { photos: all.map(({ raw }) => raw) },
  };
}

/**
 * One photo is enough to see the part, a loose part or a tangle: on a real failure only the sharpest photo
 * showed them. A strand or a lump has to show in two, so there the second highest answer counts.
 */
function combine(name: Question, values: number[]): number {
  const [highest = 0, second = highest] = values.toSorted((a, b) => b - a);
  return name === 'strand' || name === 'blob' ? second : highest;
}

async function ask(
  photo: Uint8Array,
  about: string,
  key: string,
  ownCamera: boolean,
  send: (url: string, init: RequestInit) => Promise<Response>,
): Promise<Omit<Judgement, 'raw'> & { raw: unknown }> {
  // Each name in the text is replaced by its photo.
  const assets: Record<string, { type: string; format: string; data_base64: string }> = {};
  const add = (photo: Uint8Array) => {
    const name = crypto.randomUUID();
    const data_base64 = Buffer.from(photo).toString('base64');
    assets[name] = { type: 'image', format: 'jpg', data_base64 };
    return name;
  };
  const { overview, left, right } = await viewsOf(photo);
  const questions = Object.entries(QUESTIONS).map(([name, instructions]) => [
    name,
    { type: 'noul', instructions, criteria: CRITERIA[name as Question] },
  ]);
  const state = {
    situation: `One photo of a 3D printer. ${about}`,
    notes: [ownCamera ? CAMERA.own : CAMERA.printer, ...NOTES],
    photos: [{ overview: add(overview), left: add(left), right: add(right) }],
  };
  const content = { model: MODEL, state, questions: Object.fromEntries(questions), assets };
  const response = await send(ADDRESS, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'TypeSafe-Danger-Zone-Images': 'true',
    },
    body: JSON.stringify(content),
    // The request carries the key.
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((error: Error) => {
    const why = error.name === 'TimeoutError' ? 'did not answer in time' : 'cannot be reached';
    throw new VisionError(`TypeSafe ${why}`);
  });
  const raw = await response.json().catch(() => undefined);
  if (!response.ok) throw new VisionError(refusal(response.status, raw, key));
  const parsed = reply.safeParse(raw);
  const answers = Object.keys(QUESTIONS).map((name) => [name, parsed.data?.answers[name]?.noul]);
  if (!parsed.success || answers.some(([, value]) => value === undefined)) {
    throw new VisionError('TypeSafe answered something that Seal does not understand');
  }
  const { model, usage } = parsed.data;
  return { model, answers: Object.fromEntries(answers), tokens: usage.input_tokens, raw };
}

function refusal(status: number, raw: unknown, key: string): string {
  if (status === 401) return 'TypeSafe does not know this API key';
  if (status === 429) return 'TypeSafe refuses more questions for now, the limit is reached';
  if (status === 529) return 'TypeSafe is overloaded';
  const detail = (raw as { detail?: unknown } | undefined)?.detail;
  const message =
    typeof detail === 'string' ? detail : (detail as { message?: unknown } | undefined)?.message;
  const why = typeof message === 'string' ? `: ${message.replaceAll(key, '…').slice(0, 300)}` : '';
  return `TypeSafe answered with HTTP ${status}${why}`;
}
