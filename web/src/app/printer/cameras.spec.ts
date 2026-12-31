import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Camera } from '../api/types';
import { CameraForm } from '../settings/camera-form';
import { CameraPicks } from '../settings/camera-picks';
import { CameraView } from './camera-view';

const AREA = { x: 0, y: 10, width: 100, height: 90 };
const camera = (id: string, printers: string[] = []): Camera => ({
  ...{ id, name: `Camera ${id}`, place: '192.0.2.30:8080', area: AREA, areaLive: false, printers },
});
const CAMERAS = [camera('a'), camera('b', ['Mini', 'Ender']), camera('c')];
const ADDRESS = 'http://192.0.2.31/snapshot';

async function open<T>(component: Type<T>, inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(component);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    fixture.detectChanges();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await settle();
  for (const request of http.match('/api/cameras')) request.flush(CAMERAS);
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  const type = async (id: string, value: string) => {
    const field = page.querySelector(`#${id}`) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle();
  };
  const button = (name: string) =>
    [...page.querySelectorAll('button')].find((one) => one.textContent?.trim() === name);
  return { fixture, page, http, settle, type, button };
}

describe('the cameras of a printer', () => {
  const start = async (saved: string[]) => {
    const opened = await open(CameraPicks, { printer: 'Ender', saved });
    const box = (name: string) =>
      [...opened.page.querySelectorAll('label')]
        .find((label) => label.textContent?.includes(name))
        ?.querySelector<HTMLElement>('[role=checkbox]');
    const ticked = () =>
      [...opened.page.querySelectorAll('label')]
        .filter((label) => label.querySelector('[aria-checked=true]'))
        .map((label) => label.querySelector('span')?.firstChild?.textContent?.trim());
    const sent = () => opened.http.expectOne('/api/printers/Ender/cameras');
    return { ...opened, box, ticked, sent };
  };

  it('saves a tick at once, in the order of the ticks', async () => {
    const { box, sent, settle, page } = await start(['printer']);
    // Only the other printer is news.
    expect(page.textContent).toContain(
      'Watches Mini too. The monitoring could then pause the wrong',
    );
    box('Camera c')?.click();
    await settle();
    const first = sent();
    expect(first.request.body).toEqual({ cameras: ['printer', 'c'] });
    // The next one waits until the first is saved.
    box('Camera a')?.click();
    await settle();
    first.flush({});
    await settle();
    expect(sent().request.body).toEqual({ cameras: ['printer', 'c', 'a'] });
    await settle();
    expect(box('Camera b')?.hasAttribute('disabled')).toBe(true);
    expect(box('Camera a')?.hasAttribute('disabled')).toBe(false);
  });

  it('shows again what is saved when the server refuses', async () => {
    const { box, sent, settle, page } = await start(['printer']);
    const on = () => page.querySelectorAll('[aria-checked=true]').length;
    box('From the printer')?.click();
    await settle();
    expect(on()).toBe(0);
    const call = sent();
    expect(call.request.body).toEqual({ cameras: [] });
    call.flush({ error: 'No' }, { status: 400, statusText: 'Bad' });
    await settle();
    expect(on()).toBe(1);
  });
});

describe('the live view', () => {
  it('has a switch only for several cameras, and keeps the choice', async () => {
    const { fixture, page, settle, button } = await open(CameraView, {
      ...{ printer: 'Ender', cameras: ['From the printer'] },
    });
    const picture = () => page.querySelector('canvas')?.getAttribute('aria-label');
    expect(page.querySelectorAll('button')).toHaveLength(0);
    fixture.componentRef.setInput('cameras', ['From the printer', 'Top']);
    await settle();
    expect(picture()).toBe('Camera of Ender: From the printer');
    button('Top')?.click();
    await settle();
    expect(picture()).toBe('Camera of Ender: Top');
    expect(button('Top')?.getAttribute('aria-pressed')).toBe('true');
    expect(page.querySelectorAll('canvas')).toHaveLength(1);
    fixture.componentRef.setInput('cameras', ['From the printer', 'Top', 'Side']);
    await settle();
    expect(picture()).toBe('Camera of Ender: Top');
    fixture.componentRef.setInput('cameras', ['From the printer', 'Side']);
    await settle();
    expect(picture()).toBe('Camera of Ender: From the printer');
  });
});

describe('the form of a camera', () => {
  it('needs a name and an address, and leads back to the printer', async () => {
    const { http, type, button, settle } = await open(CameraForm, { printer: 'Ender' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('camera-name', 'Top');
    expect(button('Add camera')?.disabled).toBe(true);
    await type('camera-url', ADDRESS);
    button('Add camera')?.click();
    await settle();
    const call = http.expectOne({ method: 'POST', url: '/api/cameras' });
    expect(call.request.body).toEqual({
      name: 'Top',
      url: ADDRESS,
      area: { x: 0, y: 30, width: 100, height: 70 },
    });
    call.flush({});
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/settings/printers', 'Ender', 'edit']);
  });

  it('sends only what was edited, and shows why the camera does not work', async () => {
    const { page, http, type, button, settle } = await open(CameraForm, { id: 'a' });
    expect(page.textContent).toContain('192.0.2.30:8080');
    expect(button('Save')?.disabled).toBe(true);
    // It takes a picture by itself.
    const call = http.expectOne('/api/cameras/test');
    expect(call.request.body).toEqual({ id: 'a' });
    const reason = JSON.stringify({ error: 'The camera did not answer in time' });
    call.flush(new Blob([reason]), { status: 502, statusText: 'Bad Gateway' });
    await settle();
    await settle();
    expect(page.querySelector('[role=alert]')?.textContent).toContain('did not answer in time');
    expect(page.querySelector('img')).toBeNull();
    await type('camera-name', 'Above');
    button('Save')?.click();
    await settle();
    const saved = http.expectOne({ method: 'PATCH', url: '/api/cameras/a' });
    expect(saved.request.body).toEqual({ name: 'Above' });
  });
});
