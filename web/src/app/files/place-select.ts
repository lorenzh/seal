import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { HlmNativeSelect, HlmNativeSelectOption } from '@spartan-ng/helm/native-select';
import { Slicer } from '../api/slicer';
import { idsWithin } from './tree';

/** Chooses a project or folder, or none. */
@Component({
  selector: 'app-place-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmNativeSelect, HlmNativeSelectOption],
  host: { class: 'grid min-w-0' },
  template: `
    <hlm-native-select [selectId]="selectId()" [value]="value() ?? ''" (valueChange)="value.set($event || null)">
      <option hlmNativeSelectOption value="" [selected]="value() === null">{{ none() }}</option>
      @for (folder of folders(); track folder.id) {
        <option hlmNativeSelectOption [value]="folder.id" [selected]="folder.id === value()">
          {{ folder.path }}
        </option>
      }
    </hlm-native-select>
  `,
})
export class PlaceSelect {
  readonly value = model.required<string | null>();
  readonly selectId = input.required<string>();
  /** What it means to choose no folder. */
  readonly none = input('No project');
  /** A folder that moves cannot go into itself. */
  readonly without = input<string>();
  private readonly slicer = inject(Slicer);
  protected readonly folders = computed(() => {
    const { folders } = this.slicer.library();
    const without = this.without();
    if (!without) return folders;
    const own = new Set(idsWithin(folders, without));
    return folders.filter(({ id }) => !own.has(id));
  });
}
