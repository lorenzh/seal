import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalibrationPage } from './calibration-page';

describe('CalibrationPage', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
  afterEach(() => vi.useRealTimers());

  it('keeps the step the user opened when the list refreshes', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(CalibrationPage);
    fixture.componentRef.setInput('name', 'My PLA');
    const root: HTMLElement = fixture.nativeElement;
    // Other requests stay open here, so the fixture never counts as stable.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      TestBed.tick();
    };
    const answer = async () => {
      TestBed.tick();
      for (const request of http.match(({ url }) => url === '/api/calibrations')) request.flush([]);
      await settle();
    };
    const open = () =>
      [...root.querySelectorAll('ol button[aria-expanded]')].map(
        (button) => button.getAttribute('aria-expanded') === 'true',
      );
    HTMLElement.prototype.scrollIntoView ??= () => {};

    await answer();
    expect(open()).toEqual([true, false, false]);

    root.querySelectorAll<HTMLElement>('ol button[aria-expanded]')[1]?.click();
    await settle();
    vi.advanceTimersByTime(4_000);
    await answer();
    expect(open()).toEqual([false, true, false]);
  });
});
