import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { errorText, Slicer } from '../api/slicer';
import type { Folder } from '../api/types';
import { valuesOf } from '../settings/question-form';
import { RemoveButton } from '../ui/remove-button';
import { PlaceSelect } from './place-select';
import { countOf, filesWithin, idsWithin } from './tree';

/** Creates a project or folder, or renames, moves and deletes one. */
@Component({
  selector: 'app-folder-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, PlaceSelect, RemoveButton],
  template: `
    <form class="grid grid-cols-[minmax(0,1fr)] gap-4 border-b bg-muted p-4" (submit)="save($event)">
      <div class="grid gap-1.5">
        <label hlmLabel for="folder-name">{{ folder() ? 'Name' : inside() ? 'Name of the folder' : 'Name of the project' }}</label>
        <input
          hlmInput
          id="folder-name"
          name="name"
          class="bg-background"
          maxlength="60"
          autocomplete="off"
          required
          [value]="folder()?.name ?? ''"
        />
      </div>
      @if (folder(); as own) {
        <div class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <label hlmLabel for="folder-place">Inside</label>
          <app-place-select selectId="folder-place" none="Nothing, it is a project" [without]="own.id" [(value)]="place" />
        </div>
      }
      @if (problem(); as text) {
        <p role="alert" class="text-destructive">{{ text }}</p>
      }
      <div class="flex flex-wrap gap-2">
        <button hlmBtn type="submit" [disabled]="busy()">{{ folder() ? 'Save' : 'Create' }}</button>
        <button hlmBtn type="button" variant="ghost" (click)="closed.emit()">Cancel</button>
      </div>
    </form>
    @if (folder(); as own) {
      <app-remove-button
        class="border-b p-3"
        [label]="own.parentId ? 'Delete folder' : 'Delete project'"
        [title]="question()"
        [run]="remove"
      />
    }
  `,
})
export class FolderForm {
  /** The one to change. Without it this creates one. */
  readonly folder = input<Folder>();
  /** Where a new one goes. */
  readonly inside = input<string | null>(null);
  readonly closed = output<void>();
  readonly removed = output<Folder>();

  private readonly slicer = inject(Slicer);
  protected readonly problem = signal('');
  protected readonly busy = signal(false);
  /** Keeps the choice while the list loads again. */
  protected readonly place = linkedSignal<Folder | undefined, string | null>({
    source: this.folder,
    computation: (folder, previous) =>
      previous && previous.source?.id === folder?.id ? previous.value : (folder?.parentId ?? null),
  });
  protected readonly question = computed(() => {
    const folder = this.folder();
    if (!folder) return '';
    const { folders, files } = this.slicer.library();
    const inner = idsWithin(folders, folder.id).length - 1;
    const inside = [
      ...(inner ? [countOf(inner, 'folder')] : []),
      countOf(filesWithin(folders, files, folder.id).length, 'file'),
    ];
    return `Delete ${folder.name} with ${inside.join(' and ')}? This cannot be undone. Jobs that were sliced from them stay.`;
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => host.nativeElement.querySelector('input')?.focus());
  }

  protected async save(event: Event): Promise<void> {
    const name = valuesOf(event)('name');
    const folder = this.folder();
    this.busy.set(true);
    this.problem.set('');
    try {
      if (folder) await this.slicer.changeFolder(folder.id, name, this.place());
      else await this.slicer.addFolder(name, this.inside());
      this.closed.emit();
    } catch (error) {
      this.problem.set(errorText(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly remove = async (): Promise<void> => {
    const folder = this.folder();
    if (!folder) return;
    await this.slicer.removeFolder(folder.id);
    this.removed.emit(folder);
  };
}
