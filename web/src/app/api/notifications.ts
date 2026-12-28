import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

/** Chrome and Edge ask with this whether the page should become an app. */
type InstallEvent = Event & { prompt(): Promise<unknown> };
export type NotificationState =
  | 'loading'
  /** This address has no HTTPS. */
  | 'insecure'
  /** iPhones know notifications only for apps on the home screen. */
  | 'install-first'
  | 'unsupported'
  | 'blocked'
  | 'off'
  | 'on';

/** Notifications on this device, and slicer as an app on it. */
@Injectable({ providedIn: 'root' })
export class Notifications {
  private readonly http = inject(HttpClient);
  readonly state = signal<NotificationState>('loading');
  /** Set while the browser offers to install slicer. */
  readonly install = signal<(() => void) | undefined>(undefined);

  constructor() {
    const router = inject(Router);
    addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.install.set(() => {
        this.install.set(undefined);
        void (event as InstallEvent).prompt();
      });
    });
    addEventListener('appinstalled', () => this.install.set(undefined));
    // Someone tapped a notification while slicer was open.
    navigator.serviceWorker?.addEventListener('message', ({ data }) => {
      if (typeof data?.open === 'string') void router.navigateByUrl(data.open);
    });
  }

  /**
   * Call it once someone is signed in. Tells the server again about a device that is on, and signs it up
   * again when the server had to forget it.
   */
  async start(): Promise<void> {
    if (!isSecureContext) return this.state.set('insecure');
    if (!('serviceWorker' in navigator)) return this.state.set('unsupported');
    const worker = await navigator.serviceWorker.register('/sw.js');
    if (!('PushManager' in window)) {
      const onIphone = 'standalone' in navigator && !navigator.standalone;
      return this.state.set(onIphone ? 'install-first' : 'unsupported');
    }
    if (Notification.permission === 'denied') return this.state.set('blocked');
    const device = await worker.pushManager.getSubscription();
    if (device && Notification.permission === 'granted' && !(await this.tell(device, false))) {
      try {
        await this.subscribe();
      } catch {
        return this.state.set('off');
      }
    }
    this.state.set(device ? 'on' : 'off');
  }

  /** Asks the browser for permission. It has to follow a tap. */
  async turnOn(): Promise<void> {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      this.state.set(permission === 'denied' ? 'blocked' : 'off');
      return;
    }
    await this.subscribe();
    this.state.set('on');
  }

  /** Gets a new address from the browser. The server sends a notification to it as a test. */
  private async subscribe(): Promise<void> {
    const { publicKey } = await firstValueFrom(
      this.http.get<{ publicKey: string }>('/api/security/devices'),
    );
    const { pushManager } = await navigator.serviceWorker.ready;
    // One that was made for other keys of the server would block a new one.
    await (await pushManager.getSubscription())?.unsubscribe();
    const device = await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
    await this.tell(device, true);
  }

  /** Also before signing out, so that this device learns nothing any more. */
  async turnOff(): Promise<void> {
    if (this.state() !== 'on') return;
    const { pushManager } = await navigator.serviceWorker.ready;
    const device = await pushManager.getSubscription();
    if (device) {
      const { endpoint } = device;
      await firstValueFrom(this.http.post('/api/security/devices/remove', { endpoint }));
      await device.unsubscribe();
    }
    this.state.set('off');
  }

  /** Returns whether the server sends to this device. */
  private async tell(device: PushSubscription, isNew: boolean): Promise<boolean> {
    const { endpoint, keys } = device.toJSON();
    const content = { device: { endpoint, keys }, isNew };
    const { known } = await firstValueFrom(
      this.http.post<{ known: boolean }>('/api/security/devices', content),
    );
    return known;
  }
}
