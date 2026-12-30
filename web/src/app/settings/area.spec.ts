import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { areaBetween, moved, WHOLE, withCorner } from './area';
import { BuiltInCameraPage } from './built-in-camera-page';

const AREA = { x: 10, y: 30, width: 60, height: 50 };

describe('an area', () => {
  it('goes between two points in any direction, and stays in the picture', () => {
    const area = { x: 10, y: 20, width: 50, height: 60 };
    expect(areaBetween({ x: 10, y: 20 }, { x: 60, y: 80 })).toEqual(area);
    expect(areaBetween({ x: 60, y: 80 }, { x: 10, y: 20 })).toEqual(area);
    expect(areaBetween({ x: 40, y: 40 }, { x: 140, y: -5 })).toEqual({
      ...{ x: 40, y: 0, width: 60, height: 40 },
    });
  });

  it('is never smaller than the server takes', () => {
    expect(areaBetween({ x: 95, y: 5 }, { x: 97, y: 3 })).toEqual({
      ...{ x: 80, y: 0, width: 20, height: 20 },
    });
    const corner = { right: false, bottom: true };
    expect(withCorner(AREA, corner, { x: 99, y: 0 })).toEqual({
      ...{ x: 50, y: 30, width: 20, height: 20 },
    });
  });

  it('keeps the opposite corner, and its size when it moves', () => {
    const corner = { right: true, bottom: false };
    expect(withCorner(AREA, corner, { x: 90.4, y: 10 })).toEqual({
      ...{ x: 10, y: 10, width: 80, height: 70 },
    });
    expect(moved(AREA, { x: 90, y: -90 })).toEqual({ ...AREA, x: 40, y: 0 });
  });
});

describe('the camera in a printer', () => {
  async function open() {
    URL.createObjectURL = () => 'blob:picture';
    URL.revokeObjectURL = () => {};
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(BuiltInCameraPage);
    fixture.componentRef.setInput('name', 'Ender');
    const http = TestBed.inject(HttpTestingController);
    const settle = async () => {
      fixture.detectChanges();
      await new Promise((done) => setTimeout(done));
      fixture.detectChanges();
    };
    await settle();
    const cameras = [{ printer: 'Ender', area: AREA, areaLive: false, used: true }];
    http.expectOne('/api/cameras/built-in').flush(cameras);
    await settle();
    const test = http.expectOne('/api/cameras/test');
    expect(test.request.body).toEqual({ printer: 'Ender' });
    test.flush(new Blob(['jpeg']));
    await settle();
    const page: HTMLElement = fixture.nativeElement;
    const press = async (label: string, key: string, times = 1) => {
      const corner = page.querySelector(`[aria-label="${label}"]`);
      for (let i = 0; i < times; i++) corner?.dispatchEvent(new KeyboardEvent('keydown', { key }));
      corner?.dispatchEvent(new KeyboardEvent('keyup', { key }));
      await settle();
    };
    const sent = () =>
      http.expectOne({ method: 'PATCH', url: '/api/printers/Ender/built-in-camera' });
    return { page, settle, press, sent };
  }

  it('saves the area once when a key is let go', async () => {
    const { page, press, sent } = await open();
    expect(page.textContent).toContain('10 to 70 % from the left, 30 to 80 % from the top');
    await press('Bottom right corner', 'ArrowRight', 5);
    expect(sent().request.body).toEqual({ area: { ...AREA, width: 65 } });
  });

  it('shows again what is saved when the server refuses', async () => {
    const { page, settle, sent } = await open();
    [...page.querySelectorAll('button')]
      .find((one) => one.textContent?.includes('Use the whole picture'))
      ?.click();
    await settle();
    expect(page.textContent).toContain('The whole picture');
    const call = sent();
    expect(call.request.body).toEqual({ area: WHOLE });
    call.flush({ error: 'No' }, { status: 400, statusText: 'Bad' });
    await settle();
    expect(page.textContent).toContain('10 to 70 % from the left');
  });

  it('shows only the area in the live view when that is ticked', async () => {
    const { page, settle, sent } = await open();
    const box = () => page.querySelector<HTMLElement>('[role=checkbox]');
    expect(box()?.getAttribute('aria-checked')).toBe('false');
    box()?.click();
    await settle();
    const call = sent();
    expect(call.request.body).toEqual({ areaLive: true });
    call.flush({ error: 'No' }, { status: 400, statusText: 'Bad' });
    await settle();
    expect(box()?.getAttribute('aria-checked')).toBe('false');
  });
});
