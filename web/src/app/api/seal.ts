import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  computed,
  DestroyRef,
  Injectable,
  inject,
  linkedSignal,
  type Resource,
} from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { firstValueFrom } from 'rxjs';
import { Login, type Proof } from './login';
import type {
  AskedControls,
  AskedPrints,
  BuiltInCamera,
  Calibration,
  CalibrationRequest,
  CameraInput,
  Check,
  Checks,
  Folder,
  Guard,
  Heated,
  Job,
  Library,
  LibraryFile,
  NewAnswers,
  Plate,
  PrintControl,
  Printer,
  PrinterAccess,
  PrinterInput,
  PrinterStatus,
  PrintPlan,
  PrintRequest,
  Profile,
  ProfileChange,
  ProfileKind,
  Settings,
  SettingsChange,
  SliceChoice,
  Spool,
  SpoolDetails,
} from './types';

const TICK_MS = 1_500;
/** Agents work on the same server, so everything can change without this page. */
const REFRESH_TICKS = 6;

/** What the server knows, kept fresh while the page is visible, and everything that changes it. */
@Injectable({ providedIn: 'root' })
export class Seal {
  private readonly http = inject(HttpClient);

  private readonly printersResource = httpResource<Printer[]>(() => '/api/printers');
  private readonly jobsResource = httpResource<Job[]>(() => '/api/jobs');
  private readonly spoolsResource = httpResource<Spool[]>(() => '/api/spools');

  private readonly libraryResource = httpResource<Library>(() => '/api/files');

  private readonly askedResource = httpResource<AskedPrints>(() => '/api/security/prints');

  private readonly controlsResource = httpResource<AskedControls>(() => '/api/security/controls');

  private readonly guardsResource = httpResource<Guard[]>(() => '/api/guards');

  private readonly heatersResource = httpResource<Heated[]>(() => '/api/heaters');

  private readonly settingsResource = httpResource<Settings>(() => '/api/settings');

  readonly printers = lastValue(this.printersResource, []);
  readonly jobs = lastValue(this.jobsResource, []);
  readonly spools = lastValue(this.spoolsResource, []);
  /** Models and documents, and the projects and folders they are in. */
  readonly library = lastValue(this.libraryResource, { folders: [], files: [] });
  /** Prints that agents ask for. */
  readonly askedPrints = lastValue(this.askedResource, { requests: [], prove: [] });
  readonly waitingPrints = computed(() =>
    this.askedPrints().requests.filter(({ state }) => state === 'waiting'),
  );
  /** What agents want to do with a printer besides printing. */
  readonly askedControls = lastValue(this.controlsResource, { requests: [] });
  readonly waitingControls = computed(() =>
    this.askedControls().requests.filter(({ state }) => state === 'waiting'),
  );
  /** Prints with the emergency pause. */
  readonly guards = lastValue(this.guardsResource, []);
  /** What Seal heats right now. */
  readonly heaters = lastValue(this.heatersResource, []);
  readonly settings = lastValue<Settings | undefined>(this.settingsResource, undefined);
  /** Shows more of what is going on inside. */
  readonly developer = computed(() => this.settings()?.developer ?? false);
  readonly loaded = computed(() => this.jobs.known() && this.spools.known());
  readonly unreachable = computed(() => this.jobsResource.status() === 'error');

  constructor() {
    const login = inject(Login);
    let ticks = 0;
    const timer = setInterval(() => {
      if (document.hidden || login.state() === 'signed-out') return;
      const all = ++ticks % REFRESH_TICKS === 0;
      const slicing = this.jobs().some(
        (job) => job.status === 'queued' || job.status === 'running',
      );
      if (all || slicing) this.jobsResource.reload();
      if (all) {
        this.printersResource.reload();
        this.spoolsResource.reload();
        this.libraryResource.reload();
        this.askedResource.reload();
        this.controlsResource.reload();
        this.guardsResource.reload();
        this.heatersResource.reload();
        this.settingsResource.reload();
      }
    }, TICK_MS);
    const refresh = () => !document.hidden && this.refresh();
    document.addEventListener('visibilitychange', refresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    });
  }

  refresh(): void {
    this.printersResource.reload();
    this.jobsResource.reload();
    this.spoolsResource.reload();
    this.libraryResource.reload();
    this.askedResource.reload();
    this.controlsResource.reload();
    this.guardsResource.reload();
    this.heatersResource.reload();
    this.settingsResource.reload();
  }

  /** Adds an STL, PDF or Markdown file to the library, to a project or folder when there is one. */
  upload(file: File, folder: string | null = null): Promise<LibraryFile> {
    const params = { name: file.name, folder: folder ?? '' };
    return this.change(this.http.post<LibraryFile>('/api/files', file, { params }));
  }

  changeFile(
    id: string,
    change: Partial<Pick<LibraryFile, 'name' | 'folderId'>>,
  ): Promise<LibraryFile> {
    return this.change(this.http.patch<LibraryFile>(`/api/files/${id}`, change));
  }

  /** Jobs that were made from it stay. */
  removeFile(id: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/files/${id}`));
  }

  addFolder(name: string, parentId: string | null): Promise<Folder> {
    return this.change(this.http.post<Folder>('/api/folders', { name, parentId }));
  }

  changeFolder(id: string, name: string, parentId: string | null): Promise<Folder> {
    return this.change(this.http.patch<Folder>(`/api/folders/${id}`, { name, parentId }));
  }

  /** Everything in it goes too. */
  removeFolder(id: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/folders/${id}`));
  }

  slice(choice: SliceChoice): Promise<Job> {
    return this.change(this.http.post<Job>('/api/jobs', choice));
  }

  /** Its G-code goes too, and its model when it is not in the library any more. */
  removeJob(id: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/jobs/${id}`));
  }

  changePlate(printer: string, plate: Plate): Promise<unknown> {
    return this.change(this.http.patch(`/api/printers/${encodeURIComponent(printer)}`, { plate }));
  }

  addPrinter(printer: PrinterInput): Promise<unknown> {
    return this.change(this.http.post('/api/printers', printer));
  }

  changePrinter(name: string, details: Partial<PrinterInput>): Promise<unknown> {
    return this.change(this.http.patch(`/api/printers/${encodeURIComponent(name)}`, details));
  }

  removePrinter(name: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/printers/${encodeURIComponent(name)}`));
  }

  /** `file` is the print that the owner sees, so that no other one is stopped. */
  controlPrint(printer: string, action: PrintControl, file: string): Promise<unknown> {
    const path = `/api/printers/${encodeURIComponent(printer)}/control`;
    return this.change(this.http.post(path, { action, file }));
  }

  /** Only looks at the printer. Fails with the reason when there is none that works. */
  testPrinter(access: PrinterAccess): Promise<{ model: string; status: PrinterStatus }> {
    return firstValueFrom(
      this.http.post<{ model: string; status: PrinterStatus }>('/api/printers/test', access),
    );
  }

  /** Which cameras watch a printer, in the order in which they show. */
  chooseCameras(printer: string, cameras: string[]): Promise<unknown> {
    const path = `/api/printers/${encodeURIComponent(printer)}/cameras`;
    return this.change(this.http.put(path, { cameras }));
  }

  addCamera(camera: CameraInput): Promise<unknown> {
    return this.change(this.http.post('/api/cameras', camera));
  }

  changeCamera(id: string, details: Partial<CameraInput>): Promise<unknown> {
    return this.change(this.http.patch(`/api/cameras/${id}`, details));
  }

  removeCamera(id: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/cameras/${id}`));
  }

  /** Which part of the pictures of the camera in a printer the monitoring sends, and the live view shows. */
  changeBuiltInCamera(
    printer: string,
    details: Partial<Pick<BuiltInCamera, 'area' | 'areaLive'>>,
  ): Promise<unknown> {
    const path = `/api/printers/${encodeURIComponent(printer)}/built-in-camera`;
    return this.change(this.http.patch(path, details));
  }

  /** Takes a photo from an address, with the saved camera `id`, or with the one in a printer. */
  async testCamera(content: { url?: string; id?: string; printer?: string }): Promise<Blob> {
    const options = { responseType: 'blob' as const };
    try {
      return await firstValueFrom(this.http.post('/api/cameras/test', content, options));
    } catch (error) {
      if (!(error instanceof HttpErrorResponse) || !(error.error instanceof Blob)) throw error;
      // The reason comes as a blob too.
      const { error: reason } = JSON.parse(await error.error.text());
      throw new Error(reason);
    }
  }

  addSpool(details: SpoolDetails): Promise<Spool> {
    return this.change(this.http.post<Spool>('/api/spools', details));
  }

  changeSpool(id: string, details: Partial<SpoolDetails>): Promise<Spool> {
    return this.change(this.http.patch<Spool>(`/api/spools/${id}`, details));
  }

  removeSpool(id: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/spools/${id}`));
  }

  removeProfile(kind: ProfileKind, name: string): Promise<unknown> {
    return this.change(this.http.delete(`/api/profiles/${kind}/${encodeURIComponent(name)}`));
  }

  saveProfile(kind: ProfileKind, name: string, change: ProfileChange): Promise<Profile> {
    return this.change(
      this.http.put<Profile>(`/api/profiles/${kind}/${encodeURIComponent(name)}`, change),
    );
  }

  /** Only checks the print. The code it returns is needed to start it. */
  preparePrint(request: PrintRequest): Promise<PrintPlan> {
    return this.change(this.http.post<PrintPlan>('/api/prints', request));
  }

  /** `guarded` turns on the emergency pause for this print. */
  startPrint(request: PrintRequest, confirmationCode: string, guarded: boolean): Promise<unknown> {
    const content = { ...request, confirmationCode, guarded };
    return this.change(this.http.post('/api/prints', content));
  }

  /** Starts a print that an agent asked for. */
  confirmPrint(id: string, proof: Proof, guarded: boolean): Promise<unknown> {
    return this.change(this.http.post('/api/security/prints/confirm', { id, proof, guarded }));
  }

  /** Lets agents pause this one print, or not any more. `file` is the print that the owner sees. */
  guardPrint(printer: string, on: boolean, file: string): Promise<unknown> {
    const path = `/api/printers/${encodeURIComponent(printer)}/guard`;
    return this.change(this.http.post(path, { on, file }));
  }

  /** Turns off the nozzle and the bed. */
  turnHeatOff(printer: string): Promise<unknown> {
    const path = `/api/printers/${encodeURIComponent(printer)}/heat-off`;
    return this.change(this.http.post(path, {}));
  }

  changeSettings(change: SettingsChange): Promise<Settings> {
    return this.change(this.http.patch<Settings>('/api/settings', change));
  }

  /** The checks of one print. */
  checks(file: string, before?: string): Promise<Checks> {
    return firstValueFrom(
      this.http.get<Checks>('/api/inspections', { params: { file, ...(before && { before }) } }),
    );
  }

  /** Looks at a printer now. Takes some seconds. */
  checkNow(printer: string): Promise<Check> {
    return firstValueFrom(this.http.post<Check>('/api/inspections', { printer }));
  }

  /** Changes nothing about the check. */
  askAgain(id: string): Promise<NewAnswers> {
    return firstValueFrom(this.http.post<NewAnswers>(`/api/inspections/${id}/again`, {}));
  }

  rateCheck(id: string, trouble: Check['trouble']): Promise<Check> {
    return firstValueFrom(this.http.patch<Check>(`/api/inspections/${id}`, { trouble }));
  }

  refusePrint(id: string): Promise<unknown> {
    return this.change(this.http.post('/api/security/prints/refuse', { id }));
  }

  /** Lets an agent control a printer once. */
  confirmControl(id: string, proof: Proof): Promise<unknown> {
    return this.change(this.http.post('/api/security/controls/confirm', { id, proof }));
  }

  refuseControl(id: string): Promise<unknown> {
    return this.change(this.http.post('/api/security/controls/refuse', { id }));
  }

  startCalibration(request: CalibrationRequest): Promise<Calibration> {
    return this.change(this.http.post<Calibration>('/api/calibrations', request));
  }

  addPhoto(id: string, photo: Blob): Promise<Calibration> {
    return this.change(this.http.post<Calibration>(`/api/calibrations/${id}/photos`, photo));
  }

  removePhoto(id: string, name: string): Promise<Calibration> {
    return this.change(this.http.delete<Calibration>(`/api/calibrations/${id}/photos/${name}`));
  }

  acceptCalibration(id: string, value: number): Promise<Calibration> {
    return this.change(this.http.post<Calibration>(`/api/calibrations/${id}/result`, { value }));
  }

  private saving: Promise<unknown> = Promise.resolve();

  /**
   * Saves what someone just chose, without a button, and says so. One after the other, so the last choice wins.
   * Returns whether it worked. When it did not, show again what is saved.
   */
  save(task: () => Promise<unknown>, done = 'Saved'): Promise<boolean> {
    const saved = this.saving.then(async () => {
      try {
        await task();
        // The same id, so that several choices in a row do not pile up.
        toast.success(done, { id: 'saved' });
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    });
    this.saving = saved;
    return saved;
  }

  private async change<T>(call: ReturnType<typeof this.http.post<T>>): Promise<T> {
    const result = await firstValueFrom(call);
    this.refresh();
    return result;
  }
}

/** Keeps the last good value while a resource loads again or fails. */
function lastValue<T>(resource: Resource<T | undefined>, initial: T) {
  const last = linkedSignal<T | undefined, T | undefined>({
    source: () => (resource.hasValue() ? (resource.value() as T) : undefined),
    computation: (value, previous) => value ?? previous?.value,
  });
  return Object.assign(
    computed(() => last() ?? initial),
    { known: computed(() => last() !== undefined) },
  );
}

export function errorText(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (typeof error.error?.error === 'string') return error.error.error;
    if (error.status === 0) return 'The server cannot be reached';
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}

export function showError(error: unknown): void {
  toast.error(errorText(error), { duration: 8_000 });
}
