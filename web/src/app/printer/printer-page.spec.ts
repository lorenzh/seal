import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Guard, Heated } from '../api/types';
import { PrinterPage } from './printer-page';

const FILE = 'part-05ab5897.gcode';
const PAUSED = {
  ...{ at: '2026-12-29T10:00:00Z', stopsAt: '2026-12-29T10:10:00Z' },
  ...{ by: 'Claude', reason: 'Strands everywhere' },
};

async function open(state: string, guards: Guard[], heaters: Heated[] = [], temperatures = {}) {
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
    ...temperatures,
  };
  const printer = { name: 'Ender', profile: 'KE', plate: 'Cool Plate', online: true, status };
  http.expectOne('/api/printers').flush([printer]);
  http.expectOne('/api/guards').flush(guards);
  http.expectOne('/api/heaters').flush(heaters);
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

it('shows what is saved again when the emergency pause could not be changed', async () => {
  for (const on of [false, true]) {
    TestBed.resetTestingModule();
    const guards = on ? [{ printer: 'Ender', file: FILE, forAgents: true }] : [];
    const { page, http, settle } = await open('printing', guards);
    const box = () => page.querySelector('app-guard-choice [role="checkbox"]') as HTMLElement;
    box().click();
    await settle();
    expect(box().getAttribute('aria-checked')).toBe(String(!on));
    const failed = { status: 502, statusText: 'Bad Gateway' };
    http.expectOne('/api/printers/Ender/guard').flush({ error: 'Not now' }, failed);
    await settle();
    expect(box().getAttribute('aria-checked')).toBe(String(on));
  }
});

it('shows the saved build plate again when another one could not be saved', async () => {
  const { page, http, settle } = await open('idle', []);
  const select = page.querySelector('select') as HTMLSelectElement;
  select.value = 'Textured PEI Plate';
  select.dispatchEvent(new Event('change'));
  await settle();
  expect(select.value).toBe('Textured PEI Plate');
  const failed = { status: 500, statusText: 'Error' };
  http.expectOne('/api/printers/Ender').flush({ error: 'Not now' }, failed);
  await settle();
  expect(select.value).toBe('Cool Plate');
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

it('shows what Seal heats and for how long, and turns it off', async () => {
  const offAt = new Date(Date.now() + 9.5 * 60_000).toISOString();
  const heaters: Heated[] = [
    { printer: 'Ender', heater: 'nozzle', target: 220, offAt },
    { printer: 'Other', heater: 'bed', target: 60, offAt },
  ];
  const { page, http, button } = await open('busy', [], heaters);
  expect(page.textContent).toContain('Seal heats the nozzle to 220 °C');
  expect(page.textContent).toContain('in 9 min');
  // It looks like a print that goes on after a pause, but there is none.
  expect(page.textContent).not.toContain('It goes on');
  button('Turn off')?.click();
  http.expectOne('/api/printers/Ender/heat-off');
});

it('shows for each heater when it turns off, if that differs', async () => {
  const [soon, later] = [4.5, 14.5].map((minutes) =>
    new Date(Date.now() + minutes * 60_000).toISOString(),
  );
  const { page } = await open(
    'idle',
    [],
    [
      { printer: 'Ender', heater: 'nozzle', target: 220, offAt: soon },
      { printer: 'Ender', heater: 'bed', target: 60, offAt: later },
    ],
  );
  expect(page.textContent).toMatch(/The nozzle turns off at .+?, in 4 min\./);
  expect(page.textContent).toMatch(/The bed turns off at .+?, in 14 min\./);
});

it('says nothing about heat while it prints', async () => {
  const offAt = new Date(Date.now() + 60_000).toISOString();
  const { page } = await open(
    'printing',
    [],
    [{ printer: 'Ender', heater: 'nozzle', target: 220, offAt }],
  );
  expect(page.textContent).not.toContain('Seal heats');
});

it('always shows the target of a heater, or that it is off', async () => {
  const { page } = await open('printing', [], [], { bed: { temperature: 31.4, target: 0 } });
  const shown = [...page.querySelectorAll('dd')].map((dd) =>
    dd.textContent?.replace(/\s+/g, ' ').trim(),
  );
  expect(shown.slice(0, 2)).toEqual(['210 °C Target 210 °C', '31 °C Off']);
});
