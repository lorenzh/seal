import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

/** Sharp enough to zoom in with two fingers, and small enough for the memory of a phone. */
const EXTRA_SHARP = 1.5;
const WIDEST_PX = 2400;

/** Draws one page while it is near the screen, and gives the memory back when it is not. */
@Directive({ selector: 'canvas[appPdfPage]' })
export class PdfPage {
  readonly document = input.required<PDFDocumentProxy>();
  readonly number = input.required<number>({ alias: 'appPdfPage' });
  private readonly canvas = inject<ElementRef<HTMLCanvasElement>>(ElementRef).nativeElement;

  constructor() {
    const near = signal(false);
    const observer = new IntersectionObserver(([entry]) => near.set(entry.isIntersecting), {
      // The page scrolls inside of the window, which rootMargin does not know about.
      scrollMargin: '100% 0px',
    });
    observer.observe(this.canvas);
    inject(DestroyRef).onDestroy(() => observer.disconnect());

    effect((onCleanup) => {
      if (!near()) return;
      const [document, number] = [this.document(), this.number()];
      let [gone, drawing]: [boolean, RenderTask | undefined] = [false, undefined];
      onCleanup(() => {
        gone = true;
        drawing?.cancel();
        this.canvas.width = this.canvas.height = 0;
      });
      const draw = async () => {
        const page = await document.getPage(number);
        if (gone) return;
        const { width, height } = page.getViewport({ scale: 1 });
        this.canvas.style.aspectRatio = `${width} / ${height}`;
        const pixels = this.canvas.clientWidth * devicePixelRatio * EXTRA_SHARP;
        const viewport = page.getViewport({ scale: Math.min(pixels, WIDEST_PX) / width });
        this.canvas.width = Math.floor(viewport.width);
        this.canvas.height = Math.floor(viewport.height);
        drawing = page.render({ canvas: this.canvas, viewport });
        await drawing.promise;
      };
      draw().catch((error) => {
        if (!gone) console.error(`Page ${number} could not be drawn:`, error);
      });
    });
  }
}

/** Shows a PDF page by page. Phones do not show one inside a page on their own. */
@Component({
  selector: 'app-pdf-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PdfPage],
  host: { class: 'block min-h-full bg-muted p-2 lg:p-4' },
  template: `
    @if (document(); as document) {
      <div class="mx-auto grid max-w-4xl gap-2 lg:gap-4">
        @for (number of pages(); track number) {
          <canvas
            class="block w-full bg-white shadow-sm"
            style="aspect-ratio: 210 / 297"
            role="img"
            [attr.aria-label]="'Page ' + number + ' of ' + pages().length"
            [appPdfPage]="number"
            [document]="document"
          ></canvas>
        }
      </div>
    } @else {
      <p class="p-4 text-center text-muted-foreground" role="status">{{ message() }}</p>
    }
  `,
})
export class PdfView {
  readonly url = input.required<string>();
  protected readonly document = signal<PDFDocumentProxy | undefined>(undefined);
  protected readonly pages = signal<number[]>([]);
  protected readonly message = signal('');

  constructor() {
    effect((onCleanup) => {
      const url = this.url();
      let [gone, task]: [boolean, PDFDocumentLoadingTask | undefined] = [false, undefined];
      onCleanup(() => {
        gone = true;
        void task?.destroy();
      });
      this.document.set(undefined);
      this.message.set('Loading');
      const load = async () => {
        // Large, so only who opens a PDF loads it.
        const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (gone) return;
        const base = new URL('pdfjs/', document.baseURI).href;
        pdf.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
        task = pdf.getDocument({
          url,
          cMapUrl: `${base}cmaps/`,
          iccUrl: `${base}iccs/`,
          standardFontDataUrl: `${base}standard_fonts/`,
          wasmUrl: `${base}wasm/`,
        });
        const loaded = await task.promise;
        if (gone) return;
        this.pages.set(Array.from({ length: loaded.numPages }, (_, i) => i + 1));
        this.document.set(loaded);
      };
      load().catch((error) => {
        if (gone) return;
        const locked = error instanceof Error && error.name === 'PasswordException';
        this.message.set(
          locked
            ? 'This PDF has a password. Download it to open it.'
            : 'This PDF cannot be shown. Try to download it.',
        );
      });
    });
  }
}
