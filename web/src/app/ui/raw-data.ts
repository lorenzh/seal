import { JsonPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Seal } from '../api/seal';

/** What the server sent, word for word. Only in developer mode. */
@Component({
  selector: 'app-raw-data',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JsonPipe],
  host: { class: 'block', '[hidden]': '!seal.developer() || !value()' },
  template: `
    @if (seal.developer() && value()) {
      <details>
        <summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-sm text-muted-foreground outline-none focus-visible:ring-3 lg:min-h-9">
          {{ label() }}
        </summary>
        <pre class="max-h-96 overflow-auto rounded-xl bg-muted p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere" tabindex="0">{{ value() | json }}</pre>
      </details>
    }
  `,
})
export class RawData {
  readonly value = input.required<unknown>();
  readonly label = input('Raw data');
  protected readonly seal = inject(Seal);
}
