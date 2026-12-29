import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideCheck,
  lucideChevronRight,
  lucideFileText,
  lucideFolder,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { filter, map } from 'rxjs';
import { errorText, Slicer, showError } from '../api/slicer';
import type { LibraryFile } from '../api/types';
import { SectionSwitch } from '../layout/section-switch';
import { day, fileSize } from '../ui/format';
import { PartPreview } from '../ui/part-preview';
import { RemoveButton } from '../ui/remove-button';
import { FolderForm } from './folder-form';
import { PlaceSelect } from './place-select';
import { countOf, filesWithin, fileTitle } from './tree';

/** All models and documents, in projects and folders. */
@Component({
  selector: 'app-files-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FolderForm,
    HlmButton,
    NgIcon,
    NgTemplateOutlet,
    PartPreview,
    PlaceSelect,
    RemoveButton,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    SectionSwitch,
  ],
  providers: [
    provideIcons({
      lucideArrowLeft,
      lucideCheck,
      lucideChevronRight,
      lucideFileText,
      lucideFolder,
    }),
  ],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane w-full lg:w-80 lg:flex-none lg:border-r" [class.max-lg:hidden]="openId()">
      <div class="pane-bar">
        @if (selecting()) {
          <h1 class="pane-title" aria-live="polite">{{ chosen().length }} selected</h1>
          <button hlmBtn variant="outline" (click)="stopSelecting()">Cancel</button>
        } @else {
          @if (current(); as folder) {
            <a
              hlmBtn
              variant="ghost"
              size="icon"
              class="-ml-2"
              routerLink="/files"
              [queryParams]="folder.parentId ? { folder: folder.parentId } : {}"
              [attr.aria-label]="'Up to ' + (parent()?.name ?? 'all files')"
            >
              <ng-icon name="lucideArrowLeft" class="text-xl" />
            </a>
          } @else {
            <app-section-switch section="parts" />
          }
          <h1 class="pane-title" [class.max-lg:sr-only]="!current()">
            {{ current()?.name ?? 'Files' }}
            @if (parent(); as folder) {
              <span class="block truncate text-sm font-normal text-muted-foreground">{{ folder.path }}</span>
            }
          </h1>
          <input #file type="file" accept=".stl,.pdf,.md,.markdown" multiple class="hidden" (change)="add(file)" />
          <button hlmBtn [disabled]="!!uploading()" (click)="file.click()">
            {{ uploading() || 'Upload' }}
          </button>
        }
      </div>
      @if (!selecting()) {
        <div class="flex flex-none flex-wrap gap-x-1 border-b px-2 py-1">
          <button hlmBtn variant="ghost" class="px-2 text-blue" [attr.aria-expanded]="form() === 'new'" (click)="toggleForm('new')">
            {{ current() ? 'New folder' : 'New project' }}
          </button>
          @if (current(); as folder) {
            <button hlmBtn variant="ghost" class="px-2 text-blue" [attr.aria-expanded]="form() === 'edit'" (click)="toggleForm('edit')">
              {{ folder.parentId ? 'Edit folder' : 'Edit project' }}
            </button>
          }
          @if (rows().length) {
            <button hlmBtn variant="ghost" class="ml-auto px-2 text-blue" (click)="startSelecting()">Select</button>
          }
        </div>
      }
      <div class="scroll-area">
        @if (form() === 'new' && !selecting()) {
          <app-folder-form [inside]="folderId()" (closed)="form.set('')" />
        } @else if (form() === 'edit' && !selecting()) {
          <app-folder-form [folder]="current()" (closed)="form.set('')" (removed)="leave($event.parentId)" />
        }
        <div class="p-2">
          @if (!selecting()) {
            <ul aria-label="Projects and folders">
              @for (folder of folders(); track folder.id) {
                <li>
                  <a class="row" routerLink="/files" [queryParams]="{ folder: folder.id }">
                    <span class="row-span-2 grid size-12 flex-none place-items-center rounded-lg bg-secondary @max-[15rem]:size-6">
                      <ng-icon name="lucideFolder" class="text-xl text-blue" aria-hidden="true" />
                    </span>
                    <span class="truncate font-medium">{{ folder.name }}</span>
                    <ng-icon name="lucideChevronRight" class="row-span-2 text-lg text-muted-foreground" aria-hidden="true" />
                    <span class="col-start-2 truncate text-sm text-muted-foreground">{{ folder.detail }}</span>
                  </a>
                </li>
              }
            </ul>
          }
          @for (group of groups(); track group.title) {
            <h2 class="px-3 pt-4 pb-1 text-sm font-normal text-muted-foreground">{{ group.title }}</h2>
            <ul>
              @for (row of group.rows; track row.id) {
                <li>
                  @if (selecting()) {
                    <button
                      type="button"
                      role="checkbox"
                      class="row w-full text-left"
                      [class.bg-secondary!]="picked().has(row.id)"
                      [attr.aria-checked]="picked().has(row.id)"
                      (click)="toggle(row.id)"
                    >
                      <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ row }" />
                    </button>
                  } @else {
                    <a class="row" [routerLink]="['/files', row.id]" routerLinkActive ariaCurrentWhenActive="page">
                      <ng-container [ngTemplateOutlet]="content" [ngTemplateOutletContext]="{ row }" />
                    </a>
                  }
                </li>
              }
            </ul>
          }
          @if (!rows().length && !folders().length) {
            <p class="px-3 py-8 text-center text-muted-foreground">
              {{ slicer.library.known() ? (current() ? 'Nothing in here yet.' : 'Upload STL, PDF or Markdown files.') : 'Loading' }}
            </p>
          }
        </div>
      </div>
      @if (selecting()) {
        <div class="grid max-h-1/2 flex-none grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto border-t p-3">
          @if (chosen().length) {
            @if (slicer.library().folders.length) {
              <label for="move-to" class="text-sm font-medium">Move to</label>
              <div class="flex flex-wrap gap-2">
                <app-place-select class="flex-[1_1_9rem]" selectId="move-to" [(value)]="target" />
                <button hlmBtn variant="outline" [disabled]="busy() || target() === folderId()" (click)="move()">Move</button>
              </div>
            }
            @if (together(); as params) {
              <a hlmBtn routerLink="/jobs/new" [queryParams]="params">
                {{ chosen().length === 1 ? 'Slice' : 'Slice together' }}
              </a>
            }
            <app-remove-button [label]="'Delete ' + count(chosen().length, 'file')" [title]="question()" [run]="remove" />
          } @else {
            <p class="flex min-h-11 items-center justify-center text-center text-sm text-muted-foreground lg:min-h-9">
              Choose files to move, slice or delete
            </p>
          }
        </div>
      }
    </section>
    <section class="pane flex-1" [class.max-lg:hidden]="!openId()">
      <router-outlet />
      @if (!openId()) {
        <p class="m-auto p-4 text-muted-foreground">Choose a file, or upload one.</p>
      }
    </section>

    <ng-template #content let-row="row">
      <span class="relative row-span-2">
        @if (row.isModel) {
          <app-part-preview [modelId]="row.id" />
        } @else {
          <span class="grid size-12 flex-none place-items-center rounded-lg bg-muted @max-[15rem]:size-6">
            <ng-icon name="lucideFileText" class="text-xl text-muted-foreground" aria-hidden="true" />
          </span>
        }
        @if (selecting()) {
          <span
            class="absolute -top-1 -left-1 flex size-5 items-center justify-center rounded-full border border-input bg-card text-background"
            [class.bg-blue!]="picked().has(row.id)"
            [class.border-blue!]="picked().has(row.id)"
            aria-hidden="true"
          >
            @if (picked().has(row.id)) {
              <ng-icon name="lucideCheck" class="text-xs" />
            }
          </span>
        }
      </span>
      <span class="col-span-2 truncate font-medium">{{ row.title }}</span>
      <span class="col-span-2 col-start-2 truncate text-sm text-muted-foreground tabular-nums">{{ row.detail }}</span>
    </ng-template>
  `,
})
export class FilesPage {
  /** From the address: the project or folder to show. */
  readonly folder = input<string>();

  protected readonly slicer = inject(Slicer);
  private readonly router = inject(Router);
  protected readonly count = countOf;
  protected readonly uploading = signal('');
  protected readonly busy = signal(false);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /** The file that is open next to the list, or instead of it on a phone. */
  protected readonly openId = computed(() => /^\/files\/([^/?#]+)/.exec(this.url())?.[1]);
  /** An open file shows the folder it is in. */
  protected readonly folderId = computed(() => {
    const { folders, files } = this.slicer.library();
    const open = files.find(({ id }) => id === this.openId());
    const wanted = open ? open.folderId : this.folder();
    return folders.find(({ id }) => id === wanted)?.id ?? null;
  });
  protected readonly current = computed(() => this.folderOf(this.folderId()));
  protected readonly parent = computed(() => this.folderOf(this.current()?.parentId));
  /** Closes when another folder shows. */
  protected readonly form = linkedSignal<string | null, '' | 'new' | 'edit'>({
    source: this.folderId,
    computation: () => '',
  });

  protected readonly folders = computed(() => {
    const { folders, files } = this.slicer.library();
    return folders
      .filter(({ parentId }) => parentId === this.folderId())
      .map(({ id, name }) => {
        const inner = folders.filter(({ parentId }) => parentId === id).length;
        const inside = countOf(filesWithin(folders, files, id).length, 'file');
        return { id, name, detail: inner ? `${countOf(inner, 'folder')}, ${inside}` : inside };
      });
  });
  protected readonly rows = computed(() =>
    this.slicer
      .library()
      .files.filter(({ folderId }) => folderId === this.folderId())
      .map(describe),
  );
  protected readonly groups = computed(() =>
    [
      { title: 'Documents', rows: this.rows().filter(({ isModel }) => !isModel) },
      { title: 'Models', rows: this.rows().filter(({ isModel }) => isModel) },
    ].filter(({ rows }) => rows.length),
  );

  /** Another folder starts without a selection. */
  protected readonly selecting = linkedSignal<string | null, boolean>({
    source: this.folderId,
    computation: () => false,
  });
  protected readonly picked = linkedSignal<boolean, ReadonlySet<string>>({
    source: this.selecting,
    computation: () => new Set(),
  });
  protected readonly target = linkedSignal<boolean, string | null>({
    source: this.selecting,
    computation: () => this.folderId(),
  });
  protected readonly chosen = computed(() =>
    this.slicer
      .library()
      .files.filter(({ id, folderId }) => folderId === this.folderId() && this.picked().has(id)),
  );
  /** What a new job needs to know. Only when all of them are models. */
  protected readonly together = computed(() => {
    const chosen = this.chosen();
    if (chosen.length > 50 || chosen.some(({ kind }) => kind !== 'model')) return undefined;
    return {
      model: chosen.map(({ id }) => id).join(),
      name: chosen.map(({ name }) => name).join(),
    };
  });
  protected readonly question = computed(
    () =>
      `Delete ${countOf(this.chosen().length, 'file')}? This cannot be undone. Jobs that were sliced from them stay.`,
  );

  protected toggleForm(form: 'new' | 'edit'): void {
    this.form.update((open) => (open === form ? '' : form));
  }

  protected startSelecting(): void {
    this.form.set('');
    this.selecting.set(true);
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
  }

  protected toggle(id: string): void {
    this.picked.update((picked) => {
      const next = new Set(picked);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected leave(folder: string | null): Promise<boolean> {
    return this.router.navigate(['/files'], { queryParams: folder ? { folder } : {} });
  }

  /** One after the other. What could not be uploaded is named, the rest is there. */
  protected async add(input: HTMLInputElement): Promise<void> {
    const files = [...(input.files ?? [])];
    const folder = this.folderId();
    input.value = '';
    const added: LibraryFile[] = [];
    for (const [i, file] of files.entries()) {
      this.uploading.set(files.length > 1 ? `${i + 1} of ${files.length}` : 'Uploading');
      try {
        added.push(await this.slicer.upload(file, folder));
      } catch (error) {
        showError(new Error(`${file.name}: ${errorText(error)}`));
      }
    }
    this.uploading.set('');
    if (files.length === 1 && added[0]) await this.router.navigate(['/files', added[0].id]);
  }

  protected async move(): Promise<void> {
    this.busy.set(true);
    try {
      const folderId = this.target();
      for (const { id } of this.chosen()) await this.slicer.changeFile(id, { folderId });
      this.stopSelecting();
    } catch (error) {
      showError(error);
    } finally {
      this.busy.set(false);
    }
  }

  /** One after the other. When one cannot go, it and the rest stay selected. */
  protected readonly remove = async (): Promise<void> => {
    const folder = this.folderId();
    for (const { id, name } of this.chosen()) {
      try {
        await this.slicer.removeFile(id);
      } catch (error) {
        throw new Error(`${name}: ${errorText(error)}`);
      }
      if (this.openId() === id) await this.leave(folder);
    }
    this.stopSelecting();
  };

  private folderOf(id: string | null | undefined) {
    return this.slicer.library().folders.find((folder) => folder.id === id);
  }
}

function describe({ id, name, kind, bytes, addedAt }: LibraryFile) {
  const isModel = kind === 'model';
  const about = [...(isModel ? [] : [/\.pdf$/i.test(name) ? 'PDF' : 'Markdown']), fileSize(bytes)];
  return { id, isModel, title: fileTitle(name), detail: [...about, day(addedAt)].join(', ') };
}
