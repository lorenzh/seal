import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Guard } from '../api/types';
import { PrinterPage } from './printer-page';

const FILE = 'part-05ab5897.gcode';
const PAUSED = {
  ...{ at: '2026-12-29T10:00:00Z', stopsAt: '2026-12-29T10:10:00Z' },
  ...{ by: 'Claude', reason: 'Strands everywhere' },
};

async function open(state: string, guards: Guard[]) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(PrinterPage);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    TestBed.tick();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await settle();
  const status = {
    ...{ state, file: FILE, ready: false, camera: false, errorCode: 0, progressPercent: 5 },
    ...{ layer: 1, totalLayers: 9, secondsLeft: 600 },
    nozzle: { temperature: 210, target: 210 },
    bed: { temperature: 60, target: 60 },
  };
  const printer = { name: 'Ender', profile: 'KE', plate: 'Cool Plate', online: true, status };
  http.expectOne('/api/printers').flush([printer]);
  http.expectOne('/api/guards').flush(guards);
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  const button = (name: string) =>
    [...page.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  return { page, http, button, settle };
}

it('turns the emergency pause on for the print that is shown', async () => {
  // It belonged to an earlier print, so it is off for this one.
  const { page, http } = await open('printing', [
    { printer: 'Ender', file: 'old.gcode', forAgents: true },
  ]);
  const box = page.querySelector('app-guard-choice [role="checkbox"]') as HTMLElement;
  expect(box.getAttribute('aria-checked')).toBe('false');
  box.click();
  const { request } = http.expectOne('/api/printers/Ender/guard');
  expect(request.body).toEqual({ on: true, file: FILE });
});

it('shows who used the emergency pause and why, and lets the owner keep the print', async () => {
  const { page, http, button } = await open('paused', [
    { printer: 'Ender', file: FILE, forAgents: true, paused: PAUSED },
  ]);
  const alert = page.querySelector('[role="alert"]')?.textContent;
  expect(alert).toContain('Claude paused this print');
  expect(alert).toContain('Strands everywhere');
  expect(button('Resume')).toBeDefined();
  button('Leave it paused')?.click();
  const { request } = http.expectOne('/api/printers/Ender/guard');
  expect(request.body).toEqual({ on: false, file: FILE });
});

it('pauses and stops only after a second yes', async () => {
  for (const [first, second, action] of [
    ['Pause…', 'Pause the print', 'pause'],
    ['Stop…', 'Stop the print', 'stop'],
  ] as const) {
    TestBed.resetTestingModule();
    const { http, button, settle } = await open('printing', []);
    button(first)?.click();
    await settle();
    http.expectNone('/api/printers/Ender/control');
    button(second)?.click();
    const { request } = http.expectOne('/api/printers/Ender/control');
    expect(request.body).toEqual({ action, file: FILE });
  }
});
