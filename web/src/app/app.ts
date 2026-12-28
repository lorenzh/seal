import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmToaster } from '@spartan-ng/helm/sonner';
import { Login } from './api/login';
import { LoginPage } from './layout/login-page';
import { Shell } from './layout/shell';
import { Daylight } from './sky/daylight';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmToaster, LoginPage, Shell],
  template: `
    @switch (login.state()) {
      @case ('signed-in') {
        <app-shell />
      }
      @case ('loading') {}
      @default {
        <app-login-page />
      }
    }
    <hlm-toaster position="top-center" [theme]="daylight.night() ? 'dark' : 'light'" />
  `,
})
export class App {
  protected readonly login = inject(Login);
  protected readonly daylight = inject(Daylight);

  constructor() {
    this.login.check();
  }
}
