import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { and, desc, eq, isNotNull, lt } from 'drizzle-orm';
import type { Db } from '../db/database.ts';
import { followedPrints, inspections } from '../db/schema.ts';
import { PrinterError, type PrinterStatus } from '../printer/printer.ts';
import type { Area } from '../vision/area.ts';
import { preparePhoto, sharpness } from '../vision/photo.ts';
import {
  judge as askTypeSafe,
  type Judgement,
  QUESTIONS,
  type Question,
  VisionError,
} from '../vision/typesafe.ts';
import { currentActor, requireOwner } from './actor.ts';
import type { Guard } from './guard.ts';
import type { PrintNews } from './print-watch.ts';
import { fileTitle, type Printers, problemsOf, type ShownStatus, type View } from './printers.ts';
import { RequestError } from './request-error.ts';
import type { Monitoring, ProblemKind, Settings } from './settings.ts';

/**
 * From here on it counts as a yes. What lies below stays visible to the owner. Chosen from the answers on good
 * prints and on a real failure, see docs/monitoring.md.
 */
const SURE: Record<ProblemKind, number> = { loose: 0.7, tangle: 0.5, strand: 0.7, blob: 0.7 };
/** What counts as the first layers when a printer does not know its layer. */
const FIRST_MS = 20 * 60_000;
const PAGE = 30;
/** So that photos never fill the disk. Usually they go with their job before that. */
const KEPT = 3000;
/** After this many failures in a row the owner hears that nobody looks. */
const MOST_FAILURES = 3;

const PROBLEMS: [ProblemKind, string][] = [
  ['loose', 'a part came off the plate'],
  ['tangle', 'loose filament strands'],
  ['strand', 'a strand that sticks up'],
  ['blob', 'a lump at the nozzle'],
];

export type Timing = { tickMs: number; betweenPhotosMs: number; secondLookMs: number };
const TIMING: Timing = { tickMs: 10_000, betweenPhotosMs: 1_200, secondLookMs: 15_000 };
/** The plate moves, so most pictures are blurred. It takes some more than it sends, and never fewer than this. */
const LEAST_TAKEN = 9;
const TAKEN_FOR_EACH = 3;
/** A camera that is this slow gets no more than it takes, so that the others do not wait for it. */
const LONGEST_MS = 20_000;
/** How often it looks again to confirm a problem. */
const SECOND_LOOKS = 3;

export type Inspection = typeof inspections.$inferSelect;

/** What one camera had to do with a check. */
export type CheckedCamera = {
  name: string;
  /** Whether it stands next to the printer and is not a part of it. */
  own: boolean;
  /** How many of the photos are from it. */
  photos: number;
  answers: Partial<Record<Question, number>> | null;
  /** Why there is no answer. */
  problem: string | null;
};
type Look = Pick<View, 'name' | 'own'> & {
  photos: Uint8Array[];
  judged?: Judgement;
  problem?: string;
};

/** All checks of one job, in short. `file` is empty for checks without a print. */
export type CheckedPrint = {
  file: string;
  printer: string;
  checks: number;
  firstAt: string;
  lastAt: string;
  /** How many of them saw a problem. */
  found: number;
  /** How many of them got no answer. */
  failed: number;
};

/** What Seal remembers about a print while it runs. */
type Followed = {
  file: string;
  since: number;
  lookedAt: number;
  failures: number;
  /** The same for each camera, by its name. */
  blind: Map<string, number>;
  told: Set<string>;
};

/**
 * Looks at running prints with a model that understands pictures, and tells the owner when something
 * seems wrong. It pauses a print only when the owner allows that, for all prints or for this one, and two checks
 * agree, and only through `Guard`.
 */
export class Inspections {
  onNews: (news: PrintNews) => void = () => {};
  private readonly followed = new Map<string, Followed>();
  private readonly busy = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly dir: string,
    private readonly printers: Printers,
    private readonly settings: Settings,
    private readonly guard: Pick<Guard, 'isOn' | 'pauseByMonitoring'>,
    private readonly judge: typeof askTypeSafe = askTypeSafe,
    private readonly timing = TIMING,
  ) {}

  /** The newest first, with the questions that the answers belong to. Agents may read them too. */
  list({
    printer,
    file,
    before,
    limit = PAGE,
  }: {
    printer?: string;
    file?: string;
    before?: string;
    limit?: number;
  } = {}) {
    const ofPrinter = printer === undefined ? undefined : eq(inspections.printer, printer);
    const entries = this.db
      .select()
      .from(inspections)
      .where(
        and(
          ofPrinter,
          file === undefined ? undefined : eq(inspections.file, file),
          before === undefined ? undefined : lt(inspections.id, before),
        ),
      )
      .orderBy(desc(inspections.id))
      .limit(limit + 1)
      .all();
    const rated = this.db
      .select({ answers: inspections.answers, trouble: inspections.trouble })
      .from(inspections)
      .where(and(ofPrinter, isNotNull(inspections.trouble)))
      .all();
    const score = scoreOf(rated);
    const developer = currentActor() === 'owner' && this.settings.get().developer;
    return {
      ...{ questions: QUESTIONS, sure: SURE, more: entries.length > limit, score },
      // The whole answer is long, and only a developer reads it.
      entries: entries
        .slice(0, limit)
        .map((entry) => (developer ? entry : { ...entry, raw: null })),
    };
  }

  /** One entry for each job that was checked. The same job has the same file when it prints again. */
  prints(): CheckedPrint[] {
    const { file, printer, at, answers } = inspections;
    const checks = this.db
      .select({ file, printer, at, answers })
      .from(inspections)
      .orderBy(desc(inspections.id))
      .all();
    // The newest check comes first, so the job that was checked last does too.
    return [...Map.groupBy(checks, (check) => check.file)].map(([name, all]) => ({
      ...{ file: name, printer: all[0]?.printer ?? '', checks: all.length },
      ...{ firstAt: all.at(-1)?.at ?? '', lastAt: all[0]?.at ?? '' },
      found: all.filter((check) => seen(check).length).length,
      failed: all.filter((check) => !check.answers).length,
    }));
  }

  /** Deletes checks with their photos. `Cleanup` decides which ones. */
  async remove(unwanted: (check: { file: string; at: string }) => boolean): Promise<void> {
    const { id, file, at } = inspections;
    const all = this.db.select({ id, file, at }).from(inspections).all();
    for (const check of all) if (unwanted(check)) await this.drop(check.id);
  }

  get(id: string): Inspection {
    const entry = this.db.select().from(inspections).where(eq(inspections.id, id)).get();
    if (!entry) throw new RequestError('This check is gone');
    return { ...entry, raw: null };
  }

  /** The owner says whether the photos show a problem, to find out how good the answers are. */
  rate(id: string, trouble: Inspection['trouble']): Inspection {
    requireOwner();
    const [entry] = this.db
      .update(inspections)
      .set({ trouble })
      .where(eq(inspections.id, id))
      .returning()
      .all();
    if (!entry) throw new RequestError('This check is gone');
    return entry;
  }

  /** One of the pictures that were sent. Their numbers go on from one camera to the next. */
  async photoFile(id: string, name: string): Promise<string> {
    const entry = this.db.select().from(inspections).where(eq(inspections.id, id)).get();
    const file = join(this.dir, id, `${Number(name)}.jpg`);
    if (!entry || !/^(0|[1-9]\d?)$/.test(name) || !(await Bun.file(file).exists())) {
      throw new RequestError('This photo is gone');
    }
    return file;
  }

  /** Looks once, whatever the printer does, to try it out. */
  async lookNow(printer: string): Promise<Inspection> {
    requireOwner();
    if (!this.settings.get().monitoring.key) {
      throw new RequestError('Enter an API key of TypeSafe in the settings first');
    }
    const status = await this.printers.status(printer);
    if (!status.camera) throw new RequestError(`${printer} has no camera that Seal can use`);
    return this.alone(printer, () => this.inspect(printer, status));
  }

  /**
   * Asks again about the photos of an earlier check, to see whether other questions do better. It changes
   * nothing about that check.
   */
  async askAgain(id: string): Promise<Pick<Inspection, 'answers' | 'tokens' | 'raw' | 'model'>> {
    requireOwner();
    const { key } = this.settings.get().monitoring;
    if (!key) throw new RequestError('Enter an API key of TypeSafe in the settings first');
    const { layer, photos, cameras } = this.get(id);
    if (!photos) throw new RequestError('This check has no photos');
    const files = await Promise.all(
      Array.from({ length: photos }, async (_, i) =>
        Bun.file(await this.photoFile(id, `${i}`)).bytes(),
      ),
    );
    // Older checks only know the camera in the printer.
    const looks = (cameras ?? [{ own: false, photos }])
      .map((look) => ({ own: look.own, photos: files.splice(0, look.photos) }))
      .filter((look) => look.photos.length);
    try {
      return together(
        await Promise.all(
          looks.map((look) => this.judge(look.photos, aboutLayer(layer), key, look.own)),
        ),
      );
    } catch (error) {
      if (error instanceof VisionError) throw new RequestError(error.message);
      throw error;
    }
  }

  /** Looks again and again. A slow check of one printer does not hold up the others. */
  start(): void {
    const next = async () => {
      await this.look().catch((error) => console.error('Looking at the prints failed:', error));
      setTimeout(next, this.timing.tickMs).unref();
    };
    next();
  }

  /** Begins the checks that are due, and returns once they are done. */
  async look(): Promise<void> {
    const { monitoring } = this.settings.get();
    if (!monitoring.on) {
      this.followed.clear();
      this.db.delete(followedPrints).run();
      return;
    }
    const printers = await this.printers.list();
    await Promise.all(
      printers.map(async (printer) => {
        if (!printer.online) return;
        const { name, status } = printer;
        // The same job has the same file when it prints again, and that is another print.
        if (status.ready && status.state !== 'busy') this.forget(name);
        if (status.state === 'paused') this.settlePause(name, status.file);
        if (status.state !== 'printing') return;
        if (!status.camera || !hasBegun(status) || this.busy.has(name)) return;
        const print = this.follow(name, status.file);
        if (Date.now() - print.lookedAt < pace(status, print, monitoring)) return;
        print.lookedAt = Date.now();
        await this.alone(name, () => this.check(name, status, print));
      }),
    );
  }

  private follow(printer: string, file: string): Followed {
    const known = this.followed.get(printer);
    if (known?.file === file) return known;
    // From before the server started again.
    const row = this.db
      .select()
      .from(followedPrints)
      .where(eq(followedPrints.printer, printer))
      .get();
    const stored = row?.file === file ? row : undefined;
    const print: Followed = {
      ...{ file, lookedAt: 0, failures: 0, blind: new Map(), told: new Set(stored?.told) },
      since: stored ? Date.parse(stored.since) : Date.now(),
    };
    this.followed.set(printer, print);
    if (!stored) this.remember(printer, print);
    return print;
  }

  private remember(printer: string, { file, since, told }: Followed): void {
    const row = { printer, file, since: new Date(since).toISOString(), told: [...told] };
    this.db
      .insert(followedPrints)
      .values(row)
      .onConflictDoUpdate({ target: followedPrints.printer, set: row })
      .run();
  }

  private forget(printer: string): void {
    this.followed.delete(printer);
    this.db.delete(followedPrints).where(eq(followedPrints.printer, printer)).run();
  }

  private async check(printer: string, status: ShownStatus, print: Followed): Promise<void> {
    const first = await this.inspect(printer, status);
    for (const { name, problem } of first.cameras ?? []) {
      print.blind.set(name, problem ? (print.blind.get(name) ?? 0) + 1 : 0);
    }
    if (first.problem) {
      print.failures++;
      if (print.failures === MOST_FAILURES) {
        this.tell(printer, print, 'nobody looks', 'Seal cannot check it', first.problem);
      }
      return;
    }
    print.failures = 0;
    for (const { name, problem } of first.cameras ?? []) {
      if (!problem || (print.blind.get(name) ?? 0) < MOST_FAILURES) continue;
      const more = `Seal cannot look through ${name}: ${problem}. Another camera still works`;
      this.tell(printer, print, `blind: ${name}`, 'is watched by one camera less', more);
    }
    const found = seen(first).filter(([name]) => !this.isDone(printer, print, name));
    // Something that only passes by, like a blurred cable, is gone in the next pictures. A real problem
    // can be hidden behind the print head, so one look without it does not settle the matter.
    for (let i = 0; i < SECOND_LOOKS && found.length; i++) {
      await Bun.sleep(this.timing.secondLookMs);
      const next = await this.inspect(printer, status);
      const both = seen(next).filter(([name]) => found.some(([other]) => other === name));
      if (!both.length) continue;
      this.change(next.id, { reported: true });
      await this.report(printer, print, both);
      return;
    }
  }

  /** Whether it may pause this print for this kind of problem. */
  private mayPause(printer: string, file: string, kind: ProblemKind): boolean {
    const { pause, pauseFor } = this.settings.get().monitoring;
    return pauseFor.includes(kind) && (pause || this.guard.isOn(printer, file));
  }

  /** Whether the owner knows about it. When they allow the pause only after that, it still pauses once. */
  private isDone(printer: string, print: Followed, kind: ProblemKind): boolean {
    return print.told.has(this.mayPause(printer, print.file, kind) ? pausedFor(kind) : kind);
  }

  /**
   * A pause that seemed to fail worked late, or the owner paused the print. Either way it needs no other pause
   * for the same problem after they resume it.
   */
  private settlePause(printer: string, file: string): void {
    const print = this.followed.get(printer);
    if (print?.file !== file) return;
    const kinds = PROBLEMS.map(([kind]) => kind).filter(
      (kind) => print.told.has(failedFor(kind)) && !print.told.has(pausedFor(kind)),
    );
    if (!kinds.length) return;
    for (const kind of kinds) print.told.add(pausedFor(kind));
    this.remember(printer, print);
  }

  /** Two checks agree. Pauses the print for the problems that the owner chose, and tells them in any case. */
  private async report(
    printer: string,
    print: Followed,
    problems: [ProblemKind, string][],
  ): Promise<void> {
    const words = problems.map(([, text]) => text).join(' and ');
    // Once for each kind and print: when the owner resumes it, they know about it.
    if (problems.some(([name]) => this.mayPause(printer, print.file, name))) {
      const again = problems.every(([name]) => print.told.has(failedFor(name)));
      let mark = pausedFor;
      try {
        const reason = `${words}, in two checks`;
        // It does not print right now. The next check looks again.
        if (!(await this.guard.pauseByMonitoring(printer, print.file, reason, again))) return;
      } catch (error) {
        if (!(error instanceof PrinterError)) throw error;
        // The owner knows that now. The next check that sees the problem tries the pause again.
        mark = failedFor;
      }
      for (const [name] of problems) print.told.add(name).add(mark(name));
      this.remember(printer, print);
      return;
    }
    for (const [name, text] of problems) {
      const more = `It looks like ${text}. Seal may not pause it for that, so look at the camera`;
      this.tell(printer, print, name, 'may have a problem', more);
    }
  }

  /** Once for each kind of problem and print, so that nobody starts to ignore it. */
  private tell(printer: string, print: Followed, kind: string, what: string, more: string): void {
    const { file, told } = print;
    if (told.has(kind)) return;
    told.add(kind);
    this.remember(printer, print);
    this.onNews({
      printer,
      file,
      title: `${fileTitle(file)} ${what}`,
      body: `${printer}. ${more}.`,
    });
  }

  /** Takes the photos, asks and remembers the answer. A failure is an entry too. */
  private async inspect(printer: string, status: ShownStatus): Promise<Inspection> {
    const { monitoring } = this.settings.get();
    const id = Bun.randomUUIDv7();
    const entry: Inspection = {
      ...{ id, at: new Date().toISOString(), printer, file: status.file, layer: status.layer },
      ...{ photos: 0, model: null, answers: null, tokens: null, milliseconds: null, raw: null },
      ...{ problem: null, cameras: null, reported: false, trouble: null },
    };
    try {
      // The built-in one only while the printer says that it has it.
      const views = this.printers
        .views(printer)
        .filter(({ own, name }) => own || status.cameras.includes(name));
      if (!views.length) throw new PrinterError(`${printer} has no camera that Seal can use`);
      const looks = await Promise.all(
        views.map((view) => this.through(printer, view, monitoring.photos)),
      );
      const photos = looks.flatMap((look) => look.photos);
      entry.photos = photos.length;
      if (photos.length) await mkdir(join(this.dir, id), { recursive: true });
      await Promise.all(photos.map((photo, i) => Bun.write(join(this.dir, id, `${i}.jpg`), photo)));
      const began = performance.now();
      const about = aboutLayer(status.layer, status.totalLayers);
      await Promise.all(looks.map((look) => this.ask(look, about, monitoring.key)));
      entry.cameras = looks.map(({ name, own, photos, judged, problem = null }) => ({
        ...{ name, own, photos: photos.length, answers: judged?.answers ?? null, problem },
      }));
      const judged = looks.flatMap((look) => look.judged ?? []);
      if (judged.length) {
        const milliseconds = Math.round(performance.now() - began);
        Object.assign(entry, { ...together(judged), milliseconds });
      } else {
        entry.problem = problemsOf(looks.map(({ name, problem = '' }) => [name, problem]));
      }
    } catch (error) {
      entry.problem = reasonFor(error);
    }
    this.db.insert(inspections).values(entry).run();
    await this.prune();
    return entry;
  }

  /** The photos of one camera, or why there are none. The other cameras go on without it. */
  private async through(printer: string, view: View, wanted: number): Promise<Look> {
    const { name, own, area } = view;
    try {
      return { name, own, photos: await this.sharpest(printer, name, area, wanted) };
    } catch (error) {
      return { name, own, photos: [], problem: reasonFor(error) };
    }
  }

  /** Every camera is a question of its own, because two photos only confirm each other from the same place. */
  private async ask(look: Look, about: string, key: string): Promise<void> {
    if (look.problem) return;
    try {
      look.judged = await this.judge(look.photos, about, key, look.own);
    } catch (error) {
      look.problem = reasonFor(error);
    }
  }

  /** The sharpest of some pictures of one camera, in the order they were taken. */
  private async sharpest(
    printer: string,
    camera: string,
    area: Area,
    wanted: number,
  ): Promise<Uint8Array[]> {
    const taken: { photo: Uint8Array; sharp: number }[] = [];
    const began = performance.now();
    const most = Math.max(LEAST_TAKEN, TAKEN_FOR_EACH * wanted);
    for (let i = 0; i < most; i++) {
      if (i >= wanted && performance.now() - began > LONGEST_MS) break;
      if (i > 0) await Bun.sleep(this.timing.betweenPhotosMs);
      const photo = await this.printers.photo(printer, camera);
      taken.push({ photo, sharp: await sharpness(photo, area) });
    }
    const best = taken.toSorted((a, b) => b.sharp - a.sharp).slice(0, wanted);
    const chosen = taken.filter((one) => best.includes(one));
    return Promise.all(chosen.map(({ photo }) => preparePhoto(photo, area)));
  }

  private async alone<T>(printer: string, task: () => Promise<T>): Promise<T> {
    if (this.busy.has(printer)) throw new RequestError('Seal looks at this printer right now');
    this.busy.add(printer);
    try {
      return await task();
    } finally {
      this.busy.delete(printer);
    }
  }

  /** The photos show the room, so they do not stay for ever. */
  private async prune(): Promise<void> {
    const ids = this.db.select({ id: inspections.id }).from(inspections);
    for (const { id } of ids.orderBy(desc(inspections.id)).all().slice(KEPT)) await this.drop(id);
  }

  private async drop(id: string): Promise<void> {
    this.db.delete(inspections).where(eq(inspections.id, id)).run();
    await rm(join(this.dir, id), { recursive: true, force: true });
  }

  private change(id: string, details: Partial<Inspection>): void {
    this.db.update(inspections).set(details).where(eq(inspections.id, id)).run();
  }
}

/**
 * Whether the first layer is under way. Before that a printer heats up, levels and cleans its nozzle, and
 * reports `printing` all the time. There is nothing to see on the plate then.
 */
function hasBegun({ nozzle, layer, totalLayers, progressPercent }: PrinterStatus): boolean {
  if (!nozzle.target || nozzle.temperature < nozzle.target - 15) return false;
  if (layer > 0) return true;
  // Some printers never tell the layer. Then the first percent has to do.
  return totalLayers === 0 && progressPercent >= 1;
}

function aboutLayer(layer: number, total?: number): string {
  if (!layer) return '';
  return total ? `It prints layer ${layer} of ${total}.` : `It prints layer ${layer}.`;
}

/** Why there is no answer, in words for the owner. */
function reasonFor(error: unknown): string {
  const known = [VisionError, PrinterError, RequestError].some((kind) => error instanceof kind);
  if (known) return (error as Error).message;
  console.error('A check failed:', error);
  return 'The photo could not be prepared';
}

/** The answers about all cameras in one. One camera that sees a problem is enough. */
function together(judged: Judgement[]): Judgement {
  const [first] = judged;
  if (!first) throw new VisionError('There is no photo to ask about');
  const names = Object.keys(QUESTIONS) as Question[];
  return {
    model: first.model,
    answers: Object.fromEntries(
      names.map((name) => [name, Math.max(...judged.map(({ answers }) => answers[name]))]),
    ) as Judgement['answers'],
    tokens: judged.reduce((sum, { tokens }) => sum + tokens, 0),
    raw: { photos: judged.flatMap(({ raw }) => raw.photos) },
  };
}

/** Remembers that it paused for this, next to the kinds that the owner heard about. */
function pausedFor(kind: ProblemKind): string {
  return `paused for ${kind}`;
}

/** Remembers that the pause for this failed, so that it is tried again without telling the owner again. */
function failedFor(kind: ProblemKind): string {
  return `could not pause for ${kind}`;
}

/** The problems that it is sure to see. */
function seen({ answers }: Pick<Inspection, 'answers'>): [ProblemKind, string][] {
  return PROBLEMS.filter(([name]) => (answers?.[name] ?? 0) >= SURE[name]);
}

/**
 * How often the owner agreed. Problems and good prints are counted apart: almost all photos are fine, so
 * a single number would look good even when every problem was missed.
 */
function scoreOf(entries: Pick<Inspection, 'answers' | 'trouble'>[]) {
  const rated = (...troubles: Inspection['trouble'][]) =>
    entries.filter((entry) => entry.answers && troubles.includes(entry.trouble));
  // An alarm about something harmless is a false one too.
  const [problems, fine] = [rated('yes'), rated('no', 'harmless')];
  const noticed = (some: typeof entries) => some.filter((entry) => seen(entry).length).length;
  return {
    ...{ problems: problems.length, noticed: noticed(problems) },
    ...{ fine: fine.length, falseAlarms: noticed(fine) },
  };
}

/** How long to wait between two looks. */
function pace({ layer }: PrinterStatus, { since }: Followed, settings: Monitoring): number {
  const { firstLayers, firstMinutes, laterMinutes } = settings;
  const early = layer ? layer <= firstLayers : firstLayers > 0 && Date.now() - since < FIRST_MS;
  return (early ? firstMinutes : laterMinutes) * 60_000;
}
