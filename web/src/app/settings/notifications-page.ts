import { ChangeDetectionStrategy, Component, inject, linkedSignal, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCheckbox } from '@spartan-ng/helm/checkbox';
import { Notifications } from '../api/notifications';
import { Seal, showError } from '../api/seal';
import type { NoticeChoice } from '../api/types';
import { SettingsPane } from './settings-pane';

const KINDS: { name: keyof NoticeChoice; label: string; help: string }[] = [
  {
    name: 'requests',
    label: 'An agent asks for something',
    help: 'A print, or control of your printer. Without your answer nothing happens.',
  },
  { name: 'finished', label: 'A print is finished', help: 'Time to take it off the plate.' },
  {
    name: 'help',
    label: 'A print needs help',
    help: 'It failed, paused by itself or is not printing any more. Also when Seal cannot turn a heater off.',
  },
  {
    name: 'emergency',
    label: 'Emergency pause',
    help: 'A print was paused because something looked wrong. Without your answer Seal stops it after 10 minutes.',
  },
  {
    name: 'checks',
    label: 'Print monitoring found something',
    help: 'Also when Seal cannot check a print.',
  },
];

/** Turns on notifications on this device, chooses what they are about, and offers to install Seal. */
@Component({
  selector: 'app-notifications-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCheckbox, SettingsPane],
  host: { class: 'contents' },
  template: `
    <app-settings-pane name="Notifications">
        <p class="text-muted-foreground">
          @switch (notifications.state()) {
            @case ('on') { On. This device tells you what you choose below. }
            @case ('insecure') { To turn them on, open Seal on its HTTPS address. }
            @case ('install-first') {
              Add Seal to your home screen first: tap Share, then "Add to Home Screen". Open it from
              there and turn them on here.
            }
            @case ('unsupported') { This browser has no notifications. }
            @case ('blocked') { Your browser blocks them. Allow them in its settings for this site. }
            @default { Off on this device. Turn them on to hear what you choose below. }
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
            Install Seal as an app
          </button>
        }
      </div>
      @if (choice(); as choice) {
        <section class="grid grid-cols-[minmax(0,1fr)] gap-3 border-t pt-5" aria-labelledby="about">
          <div>
            <h2 id="about" class="text-lg tracking-tight">What to tell you</h2>
            <p class="text-muted-foreground">For all your devices. Seal itself always shows everything.</p>
          </div>
          @for (kind of kinds; track kind.name) {
            <label class="flex min-h-11 items-center gap-3">
              <hlm-checkbox
                [checked]="choice[kind.name]"
                (checkedChange)="choose(kind.name, $event)"
              />
              <span class="min-w-0 flex-1">
                {{ kind.label }}
                <span class="block text-sm text-muted-foreground">{{ kind.help }}</span>
              </span>
            </label>
          }
        </section>
      }
    </app-settings-pane>
  `,
})
export class NotificationsPage {
  private readonly seal = inject(Seal);
  protected readonly notifications = inject(Notifications);
  protected readonly kinds = KINDS;
  protected readonly choice = linkedSignal(() => this.seal.settings()?.notifications);
  protected readonly wrapping = 'h-auto min-h-11 max-w-full whitespace-normal lg:min-h-9';
  protected readonly busy = signal(false);

  protected async choose(name: keyof NoticeChoice, on: boolean): Promise<void> {
    this.choice.update((choice) => choice && { ...choice, [name]: on });
    const change = { notifications: { [name]: on } };
    if (await this.seal.save(() => this.seal.changeSettings(change))) return;
    this.choice.set(this.seal.settings()?.notifications);
  }

  protected async run(on: boolean): Promise<void> {
    this.busy.set(true);
    await (on ? this.notifications.turnOn() : this.notifications.turnOff()).catch(showError);
    this.busy.set(false);
  }
}
