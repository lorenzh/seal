import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  ViewEncapsulation,
} from '@angular/core';
import { toHtml } from './markdown';

/** Shows a Markdown document as formatted text. */
@Component({
  selector: 'app-markdown-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The content comes from outside of the template, so the styles need plain selectors.
  encapsulation: ViewEncapsulation.None,
  host: { class: 'block px-4 py-5 lg:px-8 lg:py-6' },
  template: `
    @if (html(); as html) {
      <article class="markdown" [innerHTML]="html"></article>
    } @else {
      <p class="text-muted-foreground" role="status">{{ text.error() ? 'The document could not be loaded' : 'Loading' }}</p>
    }
  `,
  styles: `
    .markdown {
      max-width: 44rem;
      overflow-wrap: anywhere;
      font-size: 1rem;
      line-height: 1.65;

      & > * + * { margin-top: 0.9em; }
      h1, h2, h3, h4, h5, h6 { font-weight: 500; line-height: 1.3; }
      * + :is(h1, h2, h3, h4) { margin-top: 1.6em; }
      h1 { font-size: 1.5em; letter-spacing: -0.02em; }
      h2 { font-size: 1.25em; }
      h3 { font-size: 1.1em; }
      a { color: var(--coral); text-decoration: underline; text-underline-offset: 3px; }
      ul { list-style: disc; }
      ol { list-style: decimal; }
      ul, ol { padding-left: 1.5em; }
      li + li, li > :is(ul, ol) { margin-top: 0.3em; }
      code { border-radius: 0.3em; background: var(--muted); padding: 0.1em 0.35em; font-family: var(--font-mono); font-size: 0.875em; }
      pre { overflow-x: auto; border-radius: 0.6rem; background: var(--muted); padding: 0.9em 1em; overflow-wrap: normal; }
      pre code { background: none; padding: 0; }
      blockquote { border-left: 3px solid var(--line-strong); padding-left: 1em; color: var(--muted-foreground); }
      table { display: block; overflow-x: auto; border-collapse: collapse; overflow-wrap: normal; }
      th, td { border: 1px solid var(--border); padding: 0.4em 0.7em; text-align: left; }
      th { font-weight: 500; background: var(--muted); }
      hr { border-color: var(--border); }
    }
  `,
})
export class MarkdownView {
  readonly url = input.required<string>();
  protected readonly text = httpResource.text(() => this.url());
  protected readonly html = computed(() =>
    this.text.hasValue() ? toHtml(this.text.value() ?? '') || '<p>Empty</p>' : undefined,
  );
}
