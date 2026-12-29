import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { JobPage } from './job-page';

const PLATE = 'Textured PEI Plate';
const STATUS = {
  ...{ state: 'idle', ready: true, errorCode: 0, file: '', progressPercent: 0, layer: 0 },
  ...{ totalLayers: 0, secondsLeft: 0 },
  nozzle: { temperature: 20, target: 0 },
  bed: { temperature: 20, target: 0 },
};
const PRINTER = { name: 'Ender', profile: 'KE', plate: PLATE, online: true, status: STATUS };
const JOB = {
  ...{ id: 'j1', status: 'done', modelName: 'part.stl', createdAt: '2026-12-27T10:00:00Z' },
  ...{ profileCommit: 'abcdef0123', finishedAt: '2026-12-27T10:01:00Z' },
  request: {
    modelId: 'm1',
    printer: 'KE',
    process: '0.20mm Standard',
    filament: 'PLA',
    plate: PLATE,
  },
  result: {
    ...{ orcaVersion: '2.5.5', printSeconds: 600, filamentMillimeters: 900, filamentGrams: 30 },
    nozzleTemperature: { firstLayer: 220, otherLayers: 210 },
    bedTemperature: { firstLayer: 55, otherLayers: 55 },
  },
};
const spool = (id: string, filamentProfile: string, remainingGrams: number) => ({
  ...{ id, name: `Spool ${id}`, filamentProfile, remainingGrams, prints: [] },
});

async function open(
  answers: { printer?: object; printers?: object[]; spools?: object[]; job?: object } = {},
  inputs: Record<string, string> = { id: 'j1' },
) {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    deferBlockBehavior: DeferBlockBehavior.Manual,
  });
  const fixture = TestBed.createComponent(JobPage);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  fixture.detectChanges();
  http.expectOne('/api/printers').flush(answers.printers ?? [{ ...PRINTER, ...answers.printer }]);
  http.expectOne('/api/jobs').flush([answers.job ?? JOB]);
  http
    .expectOne('/api/spools')
    .flush(answers.spools ?? [spool('petg', 'PETG', 900), spool('pla', 'PLA', 500)]);
  await settle();
  const names = ['0.16mm Optimal', '0.20mm Standard', '0.24mm Draft'];
  http
    .expectOne('/api/profiles/process?printer=KE')
    .flush({ total: 3, profiles: names.map((name) => ({ name, source: 'system' })) });
  await settle();
  const page: HTMLElement = fixture.nativeElement;
  const main = () => page.querySelector('.sticky') as HTMLElement;
  return {
    page,
    main,
    settle,
    http,
    button: () => main().querySelector('button') as HTMLButtonElement,
  };
}

const pick = (page: HTMLElement, id: string, value: string) => {
  const select = page.querySelector(`#${id}`) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change'));
};

it('offers to print a finished job with the spool that fits', async () => {
  const { page, button } = await open();
  expect((page.querySelector('#spool') as HTMLSelectElement).value).toBe('pla');
  expect(button().textContent).toContain('Print…');
  expect(button().disabled).toBe(false);
});

it('slices again when another spool needs another filament', async () => {
  const { page, button, settle, http } = await open();
  pick(page, 'spool', 'petg');
  await settle();
  expect(button().textContent).toContain('Slice again');
  button().click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  expect(request.body).toEqual({ ...JOB.request, filament: 'PETG' });
});

it.each([
  ['The printer is not reachable', { printer: { online: false, status: undefined } }],
  ['The printer has the Cool Plate', { printer: { plate: 'Cool Plate' } }],
  ['Not enough filament on this spool', { spools: [spool('pla', 'PLA', 20)] }],
  [
    'busy until',
    { printer: { status: { ...STATUS, state: 'printing', ready: false, secondsLeft: 600 } } },
  ],
  // Not every printer tells how long it takes.
  [
    'The printer is busy',
    { printer: { status: { ...STATUS, state: 'printing', ready: false, secondsLeft: 0 } } },
  ],
])('does not print and says why: %s', async (reason, answers) => {
  const { main, button } = await open(answers);
  expect(button().disabled).toBe(true);
  expect(main().textContent).toContain(reason);
});

it('starts a new model with the default process and the plate on the printer', async () => {
  const { button, http } = await open({}, { model: 'm2', name: 'new.stl' });
  button().click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  expect(request.body).toEqual({
    ...{ modelId: 'm2', printer: 'KE', process: '0.20mm Standard', filament: 'PETG', plate: PLATE },
  });
});

it('leads to a request that waits for this job, and to no other', async () => {
  const { main, http, settle } = await open();
  const asked = { state: 'waiting', agent: 'Claude', printer: 'Ender', title: 'part.stl on Ender' };
  http.expectOne('/api/security/prints').flush({
    prove: ['password'],
    requests: [
      { ...asked, id: 'r1', jobId: 'j1' },
      { ...asked, id: 'r2', jobId: 'other' },
      { ...asked, id: 'r3', jobId: 'j1', state: 'refused' },
    ],
  });
  await settle();
  const links = [...main().querySelectorAll('a')].map((link) => link.getAttribute('href'));
  expect(links).toEqual(['/prints/r1']);
});

it('slices again when a model is copied, and sends everything on the plate', async () => {
  const { page, button, settle, http } = await open();
  (page.querySelector('[aria-label="Change part"]') as HTMLElement).click();
  await settle();
  const copies = page.querySelector('#copies-0') as HTMLInputElement;
  copies.value = '3';
  copies.dispatchEvent(new Event('change'));
  (page.querySelector('[aria-label="Turn 90 degrees around X"]') as HTMLElement).click();
  await settle();
  expect(button().textContent).toContain('Slice again');
  button().click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  const { modelId, ...settings } = JOB.request;
  expect(request.body).toEqual({
    ...settings,
    objects: [{ modelId, copies: 3, rotation: { x: 90, y: 0, z: 0 }, scale: 1 }],
  });
});

const DIFFERENT = {
  ...{ settings: { sparse_infill_pattern: 'gyroid', wall_loops: '4' }, speed: 80, pauses: [8] },
};

it('keeps what a job does differently, and slices again without a part of it', async () => {
  const job = { ...JOB, request: { ...JOB.request, ...DIFFERENT } };
  const { page, button, settle, http } = await open({ job });
  expect(button().textContent).toContain('Print…');
  expect(page.textContent).toContain('Gyroid, speed 80\u00a0%, Wall loops 4. Pause at 8\u00a0mm');
  (page.querySelector('app-settings-editor button') as HTMLElement).click();
  await settle();
  (page.querySelector('[aria-label="Remove the pause at 8\u00a0mm"]') as HTMLElement).click();
  (page.querySelector('[aria-label="Wall loops like the profile"]') as HTMLElement).click();
  await settle();
  expect(button().textContent).toContain('Slice again');
  button().click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  expect(request.body).toEqual({
    ...JOB.request,
    ...{ settings: { sparse_infill_pattern: 'gyroid' }, speed: 80 },
  });
});

it('sets infill, support, speed and a pause for one print', async () => {
  const { page, button, settle, http } = await open();
  (page.querySelector('app-settings-editor button') as HTMLElement).click();
  await settle();
  const type = (id: string, value: string) => {
    const field = page.querySelector(`#${id}`) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('change'));
  };
  pick(page, 'infill', 'gyroid');
  type('density', '20');
  pick(page, 'support', 'tree');
  type('speed', '500');
  type('pause', '8.2');
  page.querySelector('app-settings-editor form')?.dispatchEvent(new Event('submit'));
  await settle();
  button().click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  expect(request.body).toEqual({
    ...JOB.request,
    settings: {
      ...{ sparse_infill_pattern: 'gyroid', sparse_infill_density: '20%' },
      ...{ enable_support: '1', support_type: 'tree(auto)' },
    },
    ...{ speed: 200, pauses: [8.2] },
  });
});

it('takes the process and the plate of another printer along', async () => {
  const other = { ...PRINTER, name: 'Voron', profile: 'V2', plate: 'Cool Plate' };
  const { page, settle, http } = await open({ printers: [PRINTER, other] });
  pick(page, 'printer', 'Voron');
  await settle();
  const names = ['0.08mm Extra Fine @V2', '0.20mm Standard @V2'];
  http
    .expectOne('/api/profiles/process?printer=V2')
    .flush({ total: 2, profiles: names.map((name) => ({ name, source: 'system' })) });
  await settle();
  const button = [...page.querySelectorAll('button')].find((b) => b.textContent?.includes('Slice'));
  button?.click();
  const { request } = http.expectOne((r) => r.method === 'POST' && r.url === '/api/jobs');
  expect(request.body).toEqual({
    ...{ ...JOB.request, printer: 'V2', process: '0.20mm Standard @V2', plate: 'Cool Plate' },
  });
});
