import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';

/** Back to the list, where the list and what is selected do not fit next to each other. */
@Component({
  selector: 'app-back-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, NgIcon, RouterLink],
  providers: [provideIcons({ lucideArrowLeft })],
  host: { class: '-ml-2 lg:hidden' },
  template: `
    <a hlmBtn variant="ghost" size="icon" [routerLink]="to()" [queryParams]="params()" [attr.aria-label]="label()">
      <ng-icon name="lucideArrowLeft" class="text-xl" />
    </a>
  `,
})
export class BackLink {
  readonly to = input.required<string | string[]>();
  readonly params = input<Record<string, string>>();
  readonly label = input.required<string>();
}
