import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { SpoolForm } from '../spools/spool-form';
import { CleanupPage } from './cleanup-page';
import { MonitoringPage } from './monitoring-page';

const MONITORING = {
  ...{ on: true, pause: false, pauseFor: ['loose', 'tangle'], hasKey: true, cutPercent: 30 },
  ...{ firstLayers: 3, firstMinutes: 1, laterMinutes: 5, photos: 2 },
};
const SETTINGS = { monitoring: MONITORING, cleanup: { afterDays: 30 }, developer: false };
const SPOOL = {
  ...{ id: 'white', name: 'White', filamentProfile: 'PLA', remainingGrams: 500 },
  ...{ color: '#ffffff', note: '', prints: [] },
};

async function open<T>(component: Type<T>, id?: string) {
  const [said, failed] = [vi.spyOn(toast, 'success'), vi.spyOn(toast, 'error')];
  said.mockClear();
  failed.mockClear();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(component);
  if (id) fixture.componentRef.setInput('id', id);
  const http = TestBed.inject(HttpTestingController);
  const page: HTMLElement = fixture.nativeElement;
  const settle = async () => {
    fixture.detectChanges();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  fixture.detectChanges();
  http.expectOne('/api/settings').flush(SETTINGS);
  http.expectOne('/api/spools').flush([SPOOL]);
  await settle();
  const type = (field: string, value: string, leave = true) => {
    const input = page.querySelector<HTMLInputElement>(field);
    if (!input) throw new Error(`No ${field}`);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (leave) input.dispatchEvent(new Event('change', { bubbles: true }));
    return input;
  };
  const box = (text: string) =>
    [...page.querySelectorAll('label')]
      .find((label) => label.textContent?.includes(text))
      ?.querySelector<HTMLElement>('[role=checkbox]');
  const patch = (url: string) => http.expectOne({ method: 'PATCH', url });
  return { fixture, http, page, settle, type, box, patch, said, failed };
}

it('saves a checkbox at once, sends nothing else and says so', async () => {
  const { page, box, patch, settle, said } = await open(MonitoringPage);
  expect(page.textContent).not.toContain('Save');
  box('Pause the print when')?.click();
  await settle();
  const sent = patch('/api/settings');
  expect(sent.request.body).toEqual({ monitoring: { pause: true } });
  expect(said).not.toHaveBeenCalled();
  sent.flush({});
  await settle();
  expect(said).toHaveBeenCalledWith('Saved', { id: 'saved' });
});

it('shows again what is saved when the server refuses', async () => {
  const { box, patch, settle, said, failed } = await open(MonitoringPage);
  box('Pause the print when')?.click();
  await settle();
  expect(box('Pause the print when')?.getAttribute('aria-checked')).toBe('true');
  patch('/api/settings').flush({ error: 'No' }, { status: 400, statusText: 'Bad' });
  await settle();
  expect(box('Pause the print when')?.getAttribute('aria-checked')).toBe('false');
  expect([said.mock.calls.length, failed.mock.calls.length]).toEqual([0, 1]);
});

it('saves a number when someone leaves the field, but no wrong one', async () => {
  const { http, page, type, patch, settle } = await open(MonitoringPage);
  type('#laterMinutes', '1', false);
  await settle();
  http.expectNone({ method: 'PATCH' });
  type('#laterMinutes', '0');
  await settle();
  http.expectNone({ method: 'PATCH' });
  expect(page.querySelector('[role=alert]')?.textContent).toContain('Not saved');
  type('#laterMinutes', '10');
  await settle();
  expect(patch('/api/settings').request.body).toEqual({ monitoring: { laterMinutes: 10 } });
  expect(page.querySelector('[role=alert]')).toBeNull();
});

it('saves the number of photos, from one to five', async () => {
  const { http, type, patch, settle } = await open(MonitoringPage);
  for (const wrong of ['0', '6', '2.5']) type('#photos', wrong);
  await settle();
  http.expectNone({ method: 'PATCH' });
  type('#photos', '5');
  await settle();
  expect(patch('/api/settings').request.body).toEqual({ monitoring: { photos: 5 } });
});

it('saves what is still in a field when someone goes back', async () => {
  const { fixture, type, patch } = await open(CleanupPage);
  type('#afterDays', '60', false);
  fixture.destroy();
  await new Promise((done) => setTimeout(done));
  expect(patch('/api/settings').request.body).toEqual({ cleanup: { afterDays: 60 } });
});

it('says what a new time for old jobs means', async () => {
  const { type, patch, settle, said } = await open(CleanupPage);
  type('#afterDays', '7');
  await settle();
  patch('/api/settings').flush({});
  await settle();
  expect(said.mock.calls[0]?.[0]).toBe('Saved. Unused jobs are deleted after 7 days');
});

it('saves one detail of a spool and keeps what is typed in the next field', async () => {
  const { http, page, type, patch, settle } = await open(SpoolForm, 'white');
  expect([...page.querySelectorAll('button')].map((b) => b.textContent?.trim())).not.toContain(
    'Add spool',
  );
  type('#name', 'Snow');
  await settle();
  const sent = patch('/api/spools/white');
  expect(sent.request.body).toEqual({ name: 'Snow' });
  type('#note', 'half', false);
  sent.flush({ ...SPOOL, name: 'Snow' });
  await settle();
  for (const request of http.match('/api/spools')) request.flush([{ ...SPOOL, name: 'Snow' }]);
  await settle();
  expect(page.querySelector<HTMLTextAreaElement>('#note')?.value).toBe('half');
  type('#name', '');
  await settle();
  http.expectNone({ method: 'PATCH' });
  expect(page.textContent).toContain('Not saved');
});

it('a new spool is only added with the button', async () => {
  const { http, type, settle } = await open(SpoolForm);
  type('#name', 'New one');
  await settle();
  http.expectNone({ method: 'PATCH' });
  http.expectNone({ method: 'POST' });
});
