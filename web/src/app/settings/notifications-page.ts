import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { Notifications } from '../api/notifications';
import { showError } from '../api/slicer';
import { SettingsPane } from './settings-pane';

/** Turns on notifications on this device, and offers to install slicer. */
@Component({
  selector: 'app-notifications-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Notifications">
        <p class="text-muted-foreground">
          @switch (notifications.state()) {
            @case ('on') { On. This device tells you when an agent needs your answer, when a print ends or stops, and when
              something looks wrong. }
            @case ('insecure') { To turn them on, open slicer on its HTTPS address. }
            @case ('install-first') {
              Add slicer to your home screen first: tap Share, then "Add to Home Screen". Open it from
              there and turn them on here.
            }
            @case ('unsupported') { This browser has no notifications. }
            @case ('blocked') { Your browser blocks them. Allow them in its settings for this site. }
            @default { Hear on this device when an agent needs your answer, when a print ends or stops, and when
              something looks wrong. }
          }
        </p>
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
    </app-settings-pane>
  `,
})
export class NotificationsPage {
  protected readonly notifications = inject(Notifications);
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9';
  protected readonly busy = signal(false);

  protected async run(on: boolean): Promise<void> {
    this.busy.set(true);
    await (on ? this.notifications.turnOn() : this.notifications.turnOff()).catch(showError);
    this.busy.set(false);
  }
}
