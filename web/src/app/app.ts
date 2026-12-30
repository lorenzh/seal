import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { HlmToaster } from '@spartan-ng/helm/sonner';
import { Login } from './api/login';
import { Notifications } from './api/notifications';
import { LoginPage } from './layout/login-page';
import { Shell } from './layout/shell';
import { ConnectPage } from './settings/connect-page';
import { PassingMessages } from './ui/passing-messages';
import { Theme } from './ui/theme';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectPage, HlmToaster, LoginPage, PassingMessages, Shell],
  template: `
    @switch (login.state()) {
      @case ('signed-in') {
        @if (connecting) {
          @defer (on immediate) {
            <app-connect-page />
          }
        } @else {
          <app-shell />
        }
      }
      @case ('loading') {}
      @default {
        @defer (on immediate) {
          <app-login-page />
        }
      }
    }
    <hlm-toaster appPassing position="top-center" [theme]="theme.dark() ? 'dark' : 'light'" />
  `,
})
export class App {
  /** An agent opened the page to ask for access. */
  protected readonly connecting = location.pathname === '/connect';
  protected readonly login = inject(Login);
  protected readonly theme = inject(Theme);

  constructor() {
    this.login.check();
    const notifications = inject(Notifications);
    effect(() => {
      if (this.login.state() !== 'signed-in') return;
      notifications.start().catch(() => notifications.state.set('unsupported'));
    });
  }
}
