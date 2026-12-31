import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArchive,
  lucideBell,
  lucideBot,
  lucideCodeXml,
  lucideHistory,
  lucideScanEye,
  lucideSunMoon,
  lucideUserRound,
  lucideVideo,
  lucideWrench,
} from '@ng-icons/lucide';
import { Seal } from '../api/seal';
import type { ToolTopic } from '../api/types';
import { printer3d } from '../ui/printer-icon';
import { Theme } from '../ui/theme';

function toolCount(topics: ToolTopic[] | undefined): string {
  if (!topics) return '';
  const tools = topics.flatMap((topic) => topic.tools);
  const on = tools.filter((tool) => tool.on).length;
  return on === tools.length ? 'All' : `${on} of ${tools.length}`;
}

/** Everything that belongs to the whole server or to this device, one page for each topic. */
@Component({
  selector: 'app-settings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, RouterLink, RouterLinkActive, RouterOutlet],
  providers: [
    provideIcons({
      lucideArchive,
      lucideBell,
      lucideBot,
      lucideCodeXml,
      lucideHistory,
      lucideScanEye,
      lucideSunMoon,
      lucideUserRound,
      lucideVideo,
      lucideWrench,
      printer3d,
    }),
  ],
  host: { class: 'flex min-h-0 flex-1' },
  template: `
    <section class="pane w-full lg:w-80 lg:flex-none lg:border-r" [class.max-lg:hidden]="open()">
      <div class="pane-bar">
        <h1 class="pane-title">Settings</h1>
      </div>
      <nav aria-label="Settings" class="scroll-area p-2">
        @for (page of pages(); track page.path) {
          <a class="row" [routerLink]="['/settings', page.path]" routerLinkActive ariaCurrentWhenActive="page">
            <ng-icon class="text-xl text-muted-foreground" [name]="page.icon" aria-hidden="true" />
            <span class="min-w-0">
              <span class="block font-medium wrap-anywhere">{{ page.name }}</span>
              <span class="block text-sm text-muted-foreground">{{ page.about }}</span>
            </span>
            <span class="text-sm text-muted-foreground">{{ page.state }}</span>
          </a>
        }
      </nav>
    </section>
    <section class="pane flex-1" [class.hidden]="!open()">
      <router-outlet (activate)="open.set(true)" (deactivate)="open.set(false)" />
    </section>
  `,
})
export class SettingsPage {
  private readonly seal = inject(Seal);
  private readonly theme = inject(Theme);
  protected readonly open = signal(false);
  protected readonly pages = computed(() => {
    const settings = this.seal.settings();
    const state = (on: boolean | undefined) => (on === undefined ? '' : on ? 'On' : 'Off');
    const days = (after: number | undefined) =>
      after === undefined ? '' : after ? `${after} days` : 'Never';
    return [
      {
        ...{ path: 'account', icon: 'lucideUserRound', name: 'Account', state: '' },
        about: 'Password, passkeys, signing out',
      },
      {
        ...{ path: 'appearance', icon: 'lucideSunMoon', name: 'Appearance' },
        ...{
          about: 'On this device',
          state: { device: '', light: 'Light', dark: 'Dark' }[this.theme.choice()],
        },
      },
      {
        ...{ path: 'notifications', icon: 'lucideBell', name: 'Notifications', state: '' },
        about: 'On this device',
      },
      {
        ...{ path: 'agents', icon: 'lucideBot', name: 'Agents', state: '' },
        about: 'Who has access',
      },
      {
        ...{ path: 'mcp', icon: 'lucideWrench', name: 'MCP' },
        ...{ about: 'Which tools agents have', state: toolCount(settings?.tools) },
      },
      {
        ...{ path: 'printers', icon: 'printer3d', name: 'Printers', state: '' },
        about: 'Add, change and remove them',
      },
      {
        ...{ path: 'cameras', icon: 'lucideVideo', name: 'Cameras', state: '' },
        about: 'What watches your printers',
      },
      {
        ...{ path: 'monitoring', icon: 'lucideScanEye', name: 'Print monitoring' },
        ...{ about: 'Looks for failed prints', state: state(settings?.monitoring.on) },
      },
      {
        ...{ path: 'cleanup', icon: 'lucideArchive', name: 'Old jobs' },
        ...{ about: 'When Seal deletes them', state: days(settings?.cleanup.afterDays) },
      },
      {
        ...{ path: 'activity', icon: 'lucideHistory', name: 'Activity', state: '' },
        about: 'Who did what',
      },
      {
        ...{ path: 'developer', icon: 'lucideCodeXml', name: 'Developer' },
        ...{ about: 'What happens inside', state: state(settings?.developer) },
      },
    ];
  });
}
