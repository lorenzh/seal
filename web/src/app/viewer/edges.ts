import { Injectable, signal } from '@angular/core';
import { save, saved } from '../ui/saved';

const KEY = 'edges';

/** Whether the viewer draws a line along every edge. Remembered on this device. */
@Injectable({ providedIn: 'root' })
export class Edges {
  private readonly shown = signal(saved(KEY) !== 'off');
  readonly on = this.shown.asReadonly();

  set(on: boolean): void {
    save(KEY, on ? 'on' : 'off');
    this.shown.set(on);
  }
}
