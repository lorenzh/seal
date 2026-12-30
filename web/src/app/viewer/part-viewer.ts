import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBox, lucidePause, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSlider } from '@spartan-ng/helm/slider';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import type { BuildSpace, PlateObject } from '../api/types';
import { millimeters } from '../jobs/job-settings';
import { plainObject, sameObjects } from '../jobs/plate';
import { HEX_COLOR } from '../ui/format';
import { Theme } from '../ui/theme';
import { Edges } from './edges';
import { layersUpTo, layerTops, type Toolpath } from './gcode';
import { PartScene, type Size } from './scene';

const THUMB_PX = 24;

type View = 'model' | 'layers';
type Loaded = { models: Map<string, ArrayBuffer> } | { toolpath: Toolpath };

/** The uploaded model, or the layers of its G-code. */
@Component({
  selector: 'app-part-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmSlider, HlmToggleGroup, HlmToggleGroupItem, NgIcon],
  providers: [provideIcons({ lucideBox, lucidePause, lucideX })],
  host: { class: '@container relative block bg-linear-to-b from-haze to-background' },
  template: `
    <canvas
      #canvas
      class="absolute inset-0 size-full touch-none"
      role="img"
      [attr.aria-label]="view() === 'layers' ? 'Layers of the part' : 'Model of the part'"
    ></canvas>

    <div class="absolute top-3 left-3 flex max-w-[calc(100%-5.25rem)] flex-wrap items-center gap-2">
    @if (jobId()) {
      <div
        hlmToggleGroup
        type="single"
        [nullable]="false"
        [value]="view()"
        (valueChange)="view.set($any($event))"
        aria-label="What to show"
        class="gap-0.5 rounded-xl border bg-background p-1"
      >
        <button hlmToggleGroupItem class="rounded-lg! px-3! @max-3xs:px-1.5!" value="model">Model</button>
        <button hlmToggleGroupItem class="rounded-lg! px-3! @max-3xs:px-1.5!" value="layers">Layers</button>
      </div>
    }
      <button
        hlmBtn
        type="button"
        variant="outline"
        class="min-h-11 min-w-11 bg-background! aria-pressed:border-blue aria-pressed:text-blue @max-3xs:px-0"
        [attr.aria-pressed]="edges.on()"
        (click)="edges.set(!edges.on())"
      >
        <ng-icon name="lucideBox" aria-hidden="true" />
        <span class="@max-3xs:sr-only">Edges</span>
      </button>
    </div>

    @if (view() === 'layers' && layers() > 1) {
      <div
        class="absolute top-3 right-3 bottom-3 @max-3xs:top-19 flex w-12 flex-col items-center gap-3 rounded-xl border bg-background py-3 text-sm tabular-nums"
      >
        <span aria-hidden="true">{{ layers() }}</span>
        <div class="relative flex min-h-0 w-full flex-1 justify-center">
          <hlm-slider
            class="min-h-0! justify-center"
            orientation="vertical"
            aria-label="Layer"
            [min]="1"
            [max]="layers()"
            [value]="[layer()]"
            (valueChange)="layer.set($event[0])"
          />
          @for (mark of marks(); track mark.layer) {
            <button
              type="button"
              class="group/mark absolute right-full flex h-11 -translate-y-1/2 items-center outline-none"
              [style.top]="mark.top"
              [attr.aria-label]="'Go to the pause at ' + mark.height"
              (click)="layer.set(mark.layer)"
            >
              <span
                class="flex items-center gap-1 rounded-full bg-blue px-2 py-0.5 whitespace-nowrap text-background ring-ring/50 group-focus-visible/mark:ring-3"
              >
                <ng-icon name="lucidePause" class="text-xs" aria-hidden="true" />{{ mark.height }}
              </span>
              <span class="h-0.5 w-3 bg-blue" aria-hidden="true"></span>
            </button>
          }
        </div>
        <output class="font-medium" aria-label="Shown layer">{{ layer() }}</output>
      </div>
    }

    @if (view() === 'layers' && editable() && layer() < layers()) {
      <button
        hlmBtn
        type="button"
        variant="outline"
        class="absolute bottom-3 left-3 h-auto min-h-11 min-w-11 max-w-[calc(100%-5.25rem)] @max-3xs:px-0 bg-background! whitespace-normal tabular-nums lg:min-h-9"
        (click)="togglePause()"
      >
        <ng-icon [name]="pausesHere() ? 'lucideX' : 'lucidePause'" aria-hidden="true" />
        <span class="@max-3xs:sr-only">{{ pausesHere() ? 'Remove pause' : 'Pause here' }}, {{ heightHere() }}</span>
      </button>
    }

    @if (message(); as text) {
      <p class="absolute inset-x-4 bottom-4 text-center text-muted-foreground" role="status">
        {{ text }}
      </p>
    }
  `,
})
export class PartViewer {
  readonly modelId = input.required<string>();
  /** What is on the plate, when it is more than this model as it is. */
  readonly objects = input<PlateObject[]>();
  /** The job whose G-code to show. Without one there is only the model. */
  readonly jobId = input<string>();
  /** Of the printer, for the models. The G-code brings its own. */
  readonly space = input<BuildSpace>();
  readonly color = input<string>();
  /** Heights where the print should pause. */
  readonly pauses = model<number[]>([]);
  /** Whether the G-code does not have these pauses yet. Otherwise the layers show the ones it has. */
  readonly planned = input(false);
  /** Whether pauses can be set here. */
  readonly editable = input(false);
  /** How large the models are, in the order of `objects`. */
  readonly measured = output<Size[]>();

  protected readonly view = linkedSignal<View>(() => (this.jobId() ? 'layers' : 'model'));
  protected readonly loaded = signal<Loaded | undefined>(undefined);
  protected readonly message = signal('');
  protected readonly layers = computed(() => {
    const loaded = this.loaded();
    return loaded && 'toolpath' in loaded ? loaded.toolpath.layerEnds.length : 0;
  });
  protected readonly layer = linkedSignal(() => this.layers());
  private readonly tops = computed(() => {
    const loaded = this.loaded();
    return loaded && 'toolpath' in loaded ? layerTops(loaded.toolpath) : [];
  });
  private readonly pausedLayers = computed(() => {
    const [loaded, tops] = [this.loaded(), this.tops()];
    if (!loaded || !('toolpath' in loaded)) return [];
    if (!this.planned()) return loaded.toolpath.pauses;
    const layers = this.pauses().map((height) => layersUpTo(tops, height));
    return [...new Set(layers)].filter((layer) => layer > 0 && layer < tops.length);
  });
  protected readonly marks = computed(() =>
    this.pausedLayers().map((layer) => {
      const share = 1 - (layer - 1) / (this.layers() - 1);
      // The middle of the thumb, which stays inside the track.
      const top = `calc(${share * 100}% + ${THUMB_PX * (0.5 - share)}px)`;
      return { layer, top, height: this.height(layer) };
    }),
  );
  protected readonly pausesHere = computed(() => this.pausedLayers().includes(this.layer()));
  protected readonly heightHere = computed(() => this.height(this.layer()));

  /** Stays the same while the jobs load again, so that the view does not jump. */
  private readonly shown = computed(() => this.objects() ?? [plainObject(this.modelId(), '')], {
    equal: sameObjects,
  });
  /** The printers load again and again, and the same plate should not draw anew. */
  private readonly plate = computed(() => this.space(), {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  /** As text, so that turning a model does not load it again. */
  private readonly modelIds = computed(() =>
    [...new Set(this.shown().map((object) => object.modelId))].join(),
  );

  protected readonly edges = inject(Edges);
  private readonly theme = inject(Theme);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly scene = signal<PartScene | undefined>(undefined);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      let scene: PartScene;
      try {
        scene = new PartScene(canvas);
      } catch {
        this.message.set('This browser cannot show 3D');
        return;
      }
      const observer = new ResizeObserver(([{ contentRect }]) =>
        scene.resize(contentRect.width, contentRect.height),
      );
      observer.observe(canvas);
      scene.resize(canvas.clientWidth, canvas.clientHeight);
      this.scene.set(scene);
      destroyRef.onDestroy(() => {
        observer.disconnect();
        scene.dispose();
      });
    });

    effect((onCleanup) => {
      const jobId = this.view() === 'layers' ? this.jobId() : undefined;
      const abort = new AbortController();
      onCleanup(() => abort.abort());
      this.loaded.set(undefined);
      this.message.set('Loading');
      const loading: Promise<Loaded> = jobId
        ? readToolpath(`/jobs/${jobId}/gcode`, abort.signal).then((toolpath) => ({ toolpath }))
        : readModels(this.modelIds().split(','), abort.signal).then((models) => ({ models }));
      loading.then(
        (loaded) => {
          if (abort.signal.aborted) return;
          this.message.set('');
          this.loaded.set(loaded);
        },
        () => {
          if (!abort.signal.aborted) this.message.set('The preview could not be loaded');
        },
      );
    });

    effect(() => {
      const [scene, loaded] = [this.scene(), this.loaded()];
      if (!scene) return;
      if (!loaded) scene.clear();
      else if ('models' in loaded) {
        const pieces = this.shown().flatMap((object) => {
          const stl = loaded.models.get(object.modelId);
          return stl ? [{ ...object, stl }] : [];
        });
        // For a moment after another model came, until it is loaded too.
        if (pieces.length < this.shown().length) return;
        try {
          this.measured.emit(scene.showModels(pieces, this.plate()));
        } catch {
          this.message.set('The preview could not be loaded');
        }
      } else scene.showToolpath(loaded.toolpath);
    });
    effect(() => this.scene()?.setPauses(this.pauses()));
    effect(() => this.scene()?.setEdges(this.edges.on()));
    effect(() => {
      this.loaded();
      this.scene()?.setLayer(this.layer());
    });
    effect(() => {
      this.theme.dark();
      const color = this.color() ?? '';
      const style = getComputedStyle(document.documentElement);
      const token = (name: string) => style.getPropertyValue(name).trim();
      this.scene()?.setColors({
        part: HEX_COLOR.test(color) ? color : '#dfe3ee',
        bed: token('--secondary'),
        grid: token('--grid'),
        highlight: token('--blue'),
      });
    });
  }

  protected togglePause(): void {
    const [tops, layer] = [this.tops(), this.layer()];
    const others = this.pauses().filter((height) => layersUpTo(tops, height) !== layer);
    this.pauses.set(
      this.pausesHere() ? others : [...others, tops[layer - 1]].sort((a, b) => a - b),
    );
  }

  private height(layer: number): string {
    return millimeters(this.tops()[layer - 1] ?? 0);
  }
}

async function readModels(ids: string[], signal: AbortSignal): Promise<Map<string, ArrayBuffer>> {
  const files = await Promise.all(ids.map((id) => readModel(`/models/${id}`, signal)));
  return new Map(ids.map((id, i) => [id, files[i]]));
}

async function readModel(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

function readToolpath(url: string, signal: AbortSignal): Promise<Toolpath> {
  const { promise, resolve, reject } = Promise.withResolvers<Toolpath>();
  const worker = new Worker(new URL('./gcode.worker', import.meta.url), { type: 'module' });
  const stop = () => worker.terminate();
  signal.addEventListener('abort', stop);
  worker.onmessage = ({ data }) => {
    stop();
    if (data.toolpath) resolve(data.toolpath);
    else reject(new Error(data.error));
  };
  worker.onerror = () => {
    stop();
    reject(new Error('The preview failed'));
  };
  worker.postMessage(new URL(url, location.href).href);
  return promise;
}
