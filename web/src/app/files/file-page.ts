import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucidePencil } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Slicer, showError } from '../api/slicer';
import { BackLink } from '../ui/back-link';
import { day, fileSize, modelTitle, shortName } from '../ui/format';
import { RemoveButton } from '../ui/remove-button';
import { PartViewer } from '../viewer/part-viewer';
import { MarkdownView } from './markdown-view';
import { PdfView } from './pdf-view';
import { PlaceSelect } from './place-select';
import { fileTitle, isMarkdown } from './tree';

/** One model or document: what is in it, where it is, and the way to slice it. */
@Component({
  selector: 'app-file-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLink,
    HlmButton,
    HlmInput,
    HlmLabel,
    MarkdownView,
    NgIcon,
    PartViewer,
    PdfView,
    PlaceSelect,
    RemoveButton,
    RouterLink,
  ],
  providers: [provideIcons({ lucideDownload, lucidePencil })],
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @if (file(); as file) {
      <div class="pane-bar">
        <app-back-link to="/files" [params]="file.folderId ? { folder: file.folderId } : {}" label="All files" />
        <h1 class="pane-title">{{ title(file.name) }}</h1>
        @if (file.kind === 'document') {
          <button
            hlmBtn
            variant="outline"
            size="icon"
            class="max-lg:size-11 xl:hidden"
            aria-label="Name and place"
            [attr.aria-expanded]="details()"
            (click)="details.set(!details())"
          >
            <ng-icon name="lucidePencil" />
          </button>
        }
        <a hlmBtn variant="outline" class="max-sm:size-11 max-sm:px-0" [href]="content()" aria-label="Download file">
          <ng-icon name="lucideDownload" />
          <span class="max-sm:hidden">Download</span>
        </a>
      </div>
      <div class="flex min-h-0 flex-1 flex-col max-xl:overflow-y-auto xl:flex-row">
        @if (file.kind === 'model') {
          @defer (on immediate) {
            <app-part-viewer class="min-h-[44dvh] flex-none xl:min-h-0 xl:flex-1" [modelId]="file.id" [space]="slicer.printers()[0]?.space" />
          } @placeholder {
            <div class="min-h-[44dvh] flex-none bg-linear-to-b from-haze to-background xl:flex-1"></div>
          }
        } @else {
          <div class="min-w-0 max-xl:order-last xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            @if (markdown()) {
              @defer (on immediate) {
                <app-markdown-view [url]="content()" />
              }
            } @else {
              @defer (on immediate) {
                <app-pdf-view [url]="content()" />
              }
            }
          </div>
        }

        <div
          class="flex flex-col xl:w-76 xl:flex-none xl:overflow-y-auto xl:border-l"
          [class]="file.kind === 'document' ? 'max-xl:border-b' : ''"
          [class.max-xl:hidden]="file.kind === 'document' && !details()"
        >
          <form class="grid grid-cols-[minmax(0,1fr)] gap-4 p-4" (submit)="save($event)">
            <div class="grid gap-1.5">
              <label hlmLabel for="file-name">Name</label>
              <input
                hlmInput
                id="file-name"
                autocomplete="off"
                maxlength="120"
                required
                [value]="name()"
                (input)="name.set($any($event.target).value)"
              />
            </div>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <label hlmLabel for="file-place">Project</label>
              <app-place-select selectId="file-place" [(value)]="place" />
            </div>
            @if (changed()) {
              <button hlmBtn type="submit" variant="outline" [disabled]="busy()">Save</button>
            }
          </form>
          <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-t px-4 py-4 tabular-nums [&_dd]:text-right">
            <dt class="text-muted-foreground">Size</dt>
            <dd>{{ size(file.bytes) }}</dd>
            <dt class="text-muted-foreground">Added</dt>
            <dd>{{ date(file.addedAt) }}</dd>
          </dl>
          @if (jobs().length) {
            <div class="border-t px-2 py-3">
              <h2 id="sliced" class="px-2 pb-1 text-sm text-muted-foreground">Sliced</h2>
              <ul aria-labelledby="sliced">
                @for (job of jobs(); track job.id) {
                  <li>
                    <a
                      [routerLink]="['/jobs', job.id]"
                      class="grid min-h-11 content-center rounded-[10px] px-2 py-1 outline-none hover:bg-muted focus-visible:ring-3"
                    >
                      <span class="truncate">{{ job.title }}</span>
                      <span class="truncate text-sm text-muted-foreground">{{ job.detail }}</span>
                    </a>
                  </li>
                }
              </ul>
            </div>
          }
          <app-remove-button
            class="px-4 pb-4"
            [label]="file.kind === 'model' ? 'Delete model' : 'Delete document'"
            [title]="question()"
            [run]="remove"
          />
          @if (file.kind === 'model') {
            <div class="sticky bottom-0 mt-auto grid border-t bg-background p-3 lg:p-4">
              <a hlmBtn routerLink="/jobs/new" [queryParams]="{ model: file.id, name: file.name }">Slice</a>
            </div>
          }
        </div>
      </div>
    } @else {
      <div class="pane-bar lg:hidden"><app-back-link to="/files" label="All files" /></div>
      <p class="m-auto p-4 text-muted-foreground">
        {{ slicer.library.known() ? 'This file does not exist.' : 'Loading' }}
      </p>
    }
  `,
})
export class FilePage {
  readonly id = input.required<string>();

  protected readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly title = fileTitle;
  protected readonly size = fileSize;
  protected readonly date = day;
  protected readonly busy = signal(false);
  /** Only matters where the document needs the whole screen. */
  protected readonly details = linkedSignal({ source: this.id, computation: () => false });

  protected readonly file = computed(() =>
    this.slicer.library().files.find(({ id }) => id === this.id()),
  );
  protected readonly content = computed(() => `/api/files/${this.id()}/content`);
  protected readonly markdown = computed(() => isMarkdown(this.file()?.name ?? ''));
  // Both start again only when the file is another one now, not whenever the list loads.
  private readonly savedName = computed(() => fileTitle(this.file()?.name ?? ''));
  private readonly savedPlace = computed(() => this.file()?.folderId ?? null);
  protected readonly name = linkedSignal({
    source: () => `${this.id()} ${this.savedName()}`,
    computation: () => this.savedName(),
  });
  protected readonly place = linkedSignal({
    source: () => `${this.id()} ${this.savedPlace()}`,
    computation: () => this.savedPlace(),
  });
  protected readonly changed = computed(
    () => this.name().trim() !== this.savedName() || this.place() !== this.savedPlace(),
  );
  protected readonly jobs = computed(() =>
    this.slicer
      .jobs()
      .filter(
        ({ request }) =>
          request.modelId === this.id() ||
          request.objects?.some(({ modelId }) => modelId === this.id()),
      )
      .map(({ id, modelName, createdAt, request }) => ({
        id,
        title: modelTitle(modelName),
        detail: `${day(createdAt)}, ${shortName(request.filament)}`,
      })),
  );
  protected readonly question = computed(() => {
    const jobs = this.jobs().length ? ' The jobs that were sliced from it stay.' : '';
    return `Delete ${this.savedName()}? This cannot be undone.${jobs}`;
  });

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.changed()) return;
    this.busy.set(true);
    try {
      const [name, folderId] = [this.name().trim(), this.place()];
      await this.slicer.changeFile(this.id(), {
        ...(name !== this.savedName() && { name }),
        ...(folderId !== this.savedPlace() && { folderId }),
      });
    } catch (error) {
      showError(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly remove = async (): Promise<void> => {
    const folder = this.savedPlace();
    await this.slicer.removeFile(this.id());
    await this.router.navigate(['/files'], { queryParams: folder ? { folder } : {} });
  };
}
