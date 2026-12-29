import { ChangeDetectionStrategy, Component, inject, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideRotateCw, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { Slicer, showError } from '../api/slicer';
import type { PlateObject } from '../api/types';
import { modelTitle } from '../ui/format';
import type { Size } from '../viewer/scene';
import { AXES, type Axis, plainObject, quarterTurn } from './plate';

/** What goes on the plate: every model with its copies, size and rotation. */
@Component({
  selector: 'app-plate-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmInput, HlmLabel, NgIcon],
  providers: [provideIcons({ lucideChevronDown, lucideRotateCw, lucideTrash2 })],
  host: { class: 'grid grid-cols-[minmax(0,1fr)] gap-2' },
  template: `
    <h2 id="on-plate" class="text-sm font-medium">On the plate</h2>
    <ul class="divide-y rounded-xl border" aria-labelledby="on-plate">
      @for (object of objects(); track $index; let i = $index) {
        <li>
          <button
            type="button"
            class="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-inset"
            [attr.aria-expanded]="open() === i"
            [attr.aria-label]="'Change ' + title(object)"
            (click)="open.set(open() === i ? -1 : i)"
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium">{{ title(object) }}</span>
              <span class="block text-sm text-muted-foreground tabular-nums wrap-anywhere">{{ about(object, i) }}</span>
            </span>
            <ng-icon
              name="lucideChevronDown"
              class="flex-none text-lg text-muted-foreground transition-transform"
              [class.rotate-180]="open() === i"
              aria-hidden="true"
            />
          </button>
          @if (open() === i) {
            <div class="grid grid-cols-[minmax(0,1fr)] gap-3 px-3 pt-1 pb-3">
              <div class="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-3">
                <div class="grid gap-1.5">
                  <label hlmLabel [for]="'copies-' + i">Copies</label>
                  <input
                    hlmInput
                    type="number"
                    inputmode="numeric"
                    min="1"
                    max="100"
                    class="w-full min-w-0 tabular-nums"
                    [id]="'copies-' + i"
                    [value]="object.copies"
                    (change)="setCopies(i, $any($event.target))"
                  />
                </div>
                <div class="grid gap-1.5">
                  <label hlmLabel [for]="'scale-' + i">Size in %</label>
                  <input
                    hlmInput
                    type="number"
                    inputmode="decimal"
                    min="1"
                    max="100000"
                    step="any"
                    class="w-full min-w-0 tabular-nums"
                    [id]="'scale-' + i"
                    [value]="percent(object)"
                    (change)="setScale(i, $any($event.target))"
                  />
                </div>
              </div>
              <fieldset class="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <legend class="mb-1.5 text-sm font-medium">Rotation in degrees</legend>
                <div class="grid grid-cols-[repeat(auto-fit,minmax(4rem,1fr))] gap-2">
                  @for (axis of axes; track axis) {
                    <div class="grid gap-1.5">
                      <input
                        hlmInput
                        type="number"
                        inputmode="decimal"
                        min="-360"
                        max="360"
                        step="any"
                        class="w-full min-w-0 tabular-nums"
                        [attr.aria-label]="'Degrees around ' + axis.toUpperCase()"
                        [value]="object.rotation[axis]"
                        (change)="setAngle(i, axis, $any($event.target))"
                      />
                      <button
                        hlmBtn
                        type="button"
                        variant="outline"
                        class="min-h-11 px-2 lg:min-h-9"
                        [attr.aria-label]="'Turn 90 degrees around ' + axis.toUpperCase()"
                        (click)="turn(i, axis)"
                      >
                        <ng-icon name="lucideRotateCw" aria-hidden="true" />
                        {{ axis.toUpperCase() }}
                      </button>
                    </div>
                  }
                </div>
              </fieldset>
              @if (objects().length > 1) {
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  class="h-auto min-h-11 max-w-full justify-self-start whitespace-normal lg:min-h-9"
                  (click)="remove(i)"
                >
                  <ng-icon name="lucideTrash2" aria-hidden="true" />
                  Take off the plate
                </button>
              }
            </div>
          }
        </li>
      }
    </ul>
    <input #file type="file" accept=".stl" class="hidden" (change)="add(file)" />
    <button
      hlmBtn
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9"
      [disabled]="uploading()"
      (click)="file.click()"
    >
      {{ uploading() ? 'Uploading' : 'Add another STL' }}
    </button>
  `,
})
export class PlateEditor {
  readonly objects = model.required<PlateObject[]>();
  /** How large each of them is now, from the viewer. */
  readonly sizes = input<Size[]>([]);

  private readonly slicer = inject(Slicer);
  protected readonly axes = AXES;
  protected readonly open = signal(-1);
  protected readonly uploading = signal(false);

  protected title({ name }: PlateObject): string {
    return modelTitle(name);
  }

  protected percent({ scale }: PlateObject): number {
    return Math.round(scale * 10_000) / 100;
  }

  protected about(object: PlateObject, index: number): string {
    const size = this.sizes()[index];
    return [
      ...(object.copies > 1 ? [`${object.copies} copies`] : []),
      ...(size
        ? [`${size.map((value) => value.toFixed(value < 10 ? 1 : 0)).join(' × ')}\u00a0mm`]
        : []),
      ...(object.scale !== 1 ? [`${this.percent(object)}\u00a0%`] : []),
    ].join(', ');
  }

  protected setCopies(index: number, field: HTMLInputElement): void {
    const copies = Math.round(within(field, 1, 100));
    this.change(index, field, copies, ({ copies: before }) => before, { copies });
  }

  protected setScale(index: number, field: HTMLInputElement): void {
    const percent = within(field, 1, 100_000);
    this.change(index, field, percent, (o) => this.percent(o), { scale: percent / 100 });
  }

  protected setAngle(index: number, axis: Axis, field: HTMLInputElement): void {
    const angle = within(field, -360, 360);
    const rotation = { ...this.objects()[index].rotation, [axis]: angle };
    this.change(index, field, angle, (o) => o.rotation[axis], { rotation });
  }

  protected turn(index: number, axis: Axis): void {
    this.update(index, { rotation: quarterTurn(this.objects()[index].rotation, axis) });
  }

  protected remove(index: number): void {
    this.objects.update((objects) => objects.filter((_, i) => i !== index));
    this.open.set(-1);
  }

  protected async add(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploading.set(true);
    try {
      const { id, name } = await this.slicer.upload(file);
      this.objects.update((objects) => [...objects, plainObject(id, name)]);
    } catch (error) {
      showError(error);
    } finally {
      this.uploading.set(false);
    }
  }

  /** An empty field goes back to what was there, and a number that is too large to the limit. */
  private change(
    index: number,
    field: HTMLInputElement,
    value: number,
    before: (object: PlateObject) => number,
    changes: Partial<PlateObject>,
  ): void {
    if (Number.isNaN(value)) {
      field.value = String(before(this.objects()[index]));
      return;
    }
    field.value = String(value);
    this.update(index, changes);
  }

  private update(index: number, changes: Partial<PlateObject>): void {
    this.objects.update((objects) =>
      objects.map((object, i) => (i === index ? { ...object, ...changes } : object)),
    );
  }
}

function within(field: HTMLInputElement, min: number, max: number): number {
  return Math.min(max, Math.max(min, field.valueAsNumber));
}
