import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { Notifications } from '../api/notifications';
import { showError } from '../api/slicer';

/** Turns on notifications on this device, and offers to install slicer. */
@Component({
  selector: 'app-app-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton],
  template: `
    <section class="grid grid-cols-[minmax(0,1fr)] gap-3 py-5" aria-labelledby="this-device">
      <div class="grid grid-cols-[minmax(0,1fr)] gap-1">
        <h2 id="this-device" class="text-lg tracking-tight">Notifications</h2>
        <p class="text-muted-foreground">
          @switch (notifications.state()) {
            @case ('on') { On. This device tells you when an agent wants to print. }
            @case ('insecure') { To turn them on, open slicer on its HTTPS address. }
            @case ('install-first') {
              Add slicer to your home screen first: tap Share, then "Add to Home Screen". Open it from
              there and turn them on here.
            }
            @case ('unsupported') { This browser has no notifications. }
            @case ('blocked') { Your browser blocks them. Allow them in its settings for this site. }
            @default { Hear about it on this device when an agent wants to print. }
          }
        </p>
      </div>
      <div class="flex flex-wrap gap-2 empty:hidden">
        @switch (notifications.state()) {
          @case ('off') {
            <button hlmBtn variant="outline" [class]="wrapping" [disabled]="busy()" (click)="run(true)">
              Turn on
            </button>
          }
          @case ('on') {
            <button hlmBtn variant="outline" [class]="wrapping" [disabled]="busy()" (click)="run(false)">
              Turn off
            </button>
          }
        }
        @if (notifications.install(); as install) {
          <button hlmBtn variant="outline" [class]="wrapping" (click)="install()">
            Install slicer as an app
          </button>
        }
      </div>
    </section>
  `,
})
export class AppSection {
  protected readonly notifications = inject(Notifications);
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9';
  protected readonly busy = signal(false);

  protected async run(on: boolean): Promise<void> {
    this.busy.set(true);
    await (on ? this.notifications.turnOn() : this.notifications.turnOff()).catch(showError);
    this.busy.set(false);
  }
}
