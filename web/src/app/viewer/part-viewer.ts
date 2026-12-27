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
  signal,
  viewChild,
} from '@angular/core';
import { HlmSlider } from '@spartan-ng/helm/slider';
import { HlmToggleGroup, HlmToggleGroupItem } from '@spartan-ng/helm/toggle-group';
import { Daylight } from '../sky/daylight';
import { HEX_COLOR } from '../ui/format';
import type { Toolpath } from './gcode';
import { PartScene } from './scene';

type View = 'model' | 'layers';
type Loaded = { stl: ArrayBuffer } | { toolpath: Toolpath };

/** The uploaded model, or the layers of its G-code. */
@Component({
  selector: 'app-part-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmSlider, HlmToggleGroup, HlmToggleGroupItem],
  host: { class: '@container relative block bg-linear-to-b from-haze to-background' },
  template: `
    <canvas
      #canvas
      class="absolute inset-0 size-full touch-none"
      role="img"
      [attr.aria-label]="view() === 'layers' ? 'Layers of the part' : 'Model of the part'"
    ></canvas>

    @if (jobId()) {
      <div
        hlmToggleGroup
        type="single"
        [nullable]="false"
        [value]="view()"
        (valueChange)="view.set($any($event))"
        aria-label="What to show"
        class="absolute top-3 left-3 gap-0.5 rounded-xl border bg-background p-1"
      >
        <button hlmToggleGroupItem class="rounded-lg! px-3! @max-3xs:px-1.5!" value="model">Model</button>
        <button hlmToggleGroupItem class="rounded-lg! px-3! @max-3xs:px-1.5!" value="layers">Layers</button>
      </div>
    }

    @if (view() === 'layers' && layers() > 1) {
      <div
        class="absolute top-3 right-3 bottom-3 @max-3xs:top-19 flex w-12 flex-col items-center gap-3 rounded-xl border bg-background py-3 text-sm tabular-nums"
      >
        <span aria-hidden="true">{{ layers() }}</span>
        <hlm-slider
          class="min-h-0! flex-1 justify-center"
          orientation="vertical"
          aria-label="Layer"
          [min]="1"
          [max]="layers()"
          [value]="[layer()]"
          (valueChange)="layer.set($event[0])"
        />
        <output class="font-medium" aria-label="Shown layer">{{ layer() }}</output>
      </div>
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
  /** The job whose G-code to show. Without one there is only the model. */
  readonly jobId = input<string>();
  readonly color = input<string>();

  protected readonly view = linkedSignal<View>(() => (this.jobId() ? 'layers' : 'model'));
  protected readonly loaded = signal<Loaded | undefined>(undefined);
  protected readonly message = signal('');
  protected readonly layers = computed(() => {
    const loaded = this.loaded();
    return loaded && 'toolpath' in loaded ? loaded.toolpath.layerEnds.length : 0;
  });
  protected readonly layer = linkedSignal(() => this.layers());

  private readonly daylight = inject(Daylight);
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
        : readModel(`/models/${this.modelId()}`, abort.signal).then((stl) => ({ stl }));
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
      else if ('stl' in loaded) scene.showModel(loaded.stl);
      else scene.showToolpath(loaded.toolpath);
    });
    effect(() => {
      this.loaded();
      this.scene()?.setLayer(this.layer());
    });
    effect(() => {
      this.daylight.night();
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
