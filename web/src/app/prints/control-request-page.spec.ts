import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Login } from '../api/login';
import type { AskedControl, PrinterStatus } from '../api/types';
import { goesOn } from '../printer/states';
import { ControlRequestPage } from './control-request-page';

const ASKED = {
  ...{ id: 'c1', agent: 'Claude', printer: 'Ender', title: 'Something', state: 'waiting' },
  ...{ askedAt: '2026-12-29T10:00:00.000Z', expiresAt: '2026-12-29T10:10:00.000Z' },
};

async function open(asked: Partial<AskedControl>, prove = ['password']) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(ControlRequestPage);
  fixture.componentRef.setInput('id', 'c1');
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    TestBed.tick();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await settle();
  http.expectOne('/api/security/controls').flush({
    requests: [
      { ...ASKED, ...asked },
      { ...ASKED, ...asked, id: 'c2' },
    ],
  });
  http.expectOne('/api/security/prints').flush({ requests: [], prove });
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  const button = () => page.querySelector('button[type="submit"]') as HTMLButtonElement;
  const openOther = () => {
    fixture.componentRef.setInput('id', 'c2');
    return settle();
  };
  return { page, button, http, settle, openOther };
}

it('stops a print only with the proof of the owner', async () => {
  const { page, button, http } = await open({ action: 'stop', file: 'part-05ab5897.gcode' });
  expect(page.querySelector('h2')?.textContent).toContain('Claude wants to stop part');
  expect(button().textContent).toContain('Stop print');
  (page.querySelector('#proof') as HTMLInputElement).value = 'secret';
  button().click();
  await new Promise((done) => setTimeout(done));
  const { request } = http.expectOne('/api/security/controls/confirm');
  expect(request.body).toEqual({ id: 'c1', proof: { password: 'secret' } });
});

it('moves the head only over an empty plate', async () => {
  const { page, button, settle } = await open({
    ...{ action: 'move', position: { x: 110, y: 100, z: 50 } },
  });
  expect(page.textContent).toContain('X 110, Y 100, Z 50 mm');
  expect(button().disabled).toBe(true);
  (page.querySelector('[role="checkbox"]') as HTMLElement).click();
  await settle();
  expect(button().disabled).toBe(false);
});

it('asks again whether the plate is empty for another request', async () => {
  const { page, button, settle, openOther } = await open({ action: 'move', position: { z: 50 } });
  (page.querySelector('[role="checkbox"]') as HTMLElement).click();
  await settle();
  expect(button().disabled).toBe(false);
  await openOther();
  expect(page.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('false');
  expect(button().disabled).toBe(true);
});

it('does not use a passkey for a request that was opened after it was asked for', async () => {
  const passkey = Promise.withResolvers<never>();
  vi.spyOn(Login.prototype, 'askPasskey').mockReturnValue(passkey.promise);
  const { page, button, http, settle, openOther } = await open(
    { action: 'stop', file: 'a.gcode' },
    ['passkey'],
  );
  TestBed.inject(Login).passkeysWork.set(true);
  await settle();
  button().click();
  await openOther();
  passkey.resolve({ id: 'signed' } as never);
  await settle();
  http.expectNone('/api/security/controls/confirm');
  expect(page.querySelector('[role="alert"]')?.textContent).toContain('Nothing was confirmed');
});

it('shows only the axes and temperatures that an agent asks for', async () => {
  const move = await open({ action: 'move', position: { z: 50 } });
  expect(move.page.querySelector('dl')?.textContent).toContain('Z 50 mm');
  expect(move.page.querySelector('dl')?.textContent).not.toContain('X');
  TestBed.resetTestingModule();
  const { page, button } = await open({ action: 'heat', heat: { nozzle: 220 } });
  expect(page.querySelector('h2')?.textContent).toContain('Claude wants to heat the nozzle');
  expect(page.querySelector('dl')?.textContent).toMatch(/Nozzle\s*220 °C/);
  expect(page.querySelector('dl')?.textContent).not.toContain('Bed');
  expect(button().disabled).toBe(false);
});

it('knows a print that heats up to go on from a printer that moves', () => {
  const status = {
    ...{ state: 'busy', file: 'part.gcode', progressPercent: 2 },
    nozzle: { temperature: 150, target: 210 },
  } as PrinterStatus;
  expect(goesOn(status)).toBe(true);
  expect(goesOn({ ...status, nozzle: { temperature: 25, target: 0 } })).toBe(false);
  expect(goesOn({ ...status, state: 'paused' })).toBe(false);
});
