import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { JobsPage } from './jobs-page';

const job = (id: string, more: object = {}) => ({
  ...{ id, status: 'done', modelName: `${id}.stl`, createdAt: '2026-12-27T10:00:00Z' },
  request: { modelId: `m-${id}`, filament: 'PLA' },
  result: { printSeconds: 600, filamentGrams: 30 },
  ...more,
});

it('deletes the selected jobs one by one, and stops where the server refuses', async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  const fixture = TestBed.createComponent(JobsPage);
  const http = TestBed.inject(HttpTestingController);
  const page: HTMLElement = fixture.nativeElement;
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const button = (text: string) =>
    [...page.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
  const jobs = [job('a'), job('b', { setup: {} }), job('c'), job('d', { status: 'running' })];
  fixture.detectChanges();
  http.expectOne('/api/printers').flush([]);
  http.expectOne('/api/jobs').flush(jobs);
  http.expectOne('/api/spools').flush([]);
  await settle();

  button('Select')?.click();
  await settle();
  const boxes = [...page.querySelectorAll<HTMLButtonElement>('[role=checkbox]')];
  expect(boxes.map((box) => box.disabled)).toEqual([false, false, false, true]);
  boxes[0].click();
  boxes[1].click();
  await settle();
  expect(page.querySelector('h1')?.textContent).toContain('2 selected');
  button('Delete 2 jobs')?.click();
  await settle();
  expect(page.textContent).toContain('1 of them is a calibration');
  http.expectNone((r) => r.method === 'DELETE');

  page.querySelector('app-question-form form')?.dispatchEvent(new Event('submit'));
  await settle();
  const deleted = () => http.expectOne((r) => r.method === 'DELETE');
  const first = deleted();
  expect(first.request.url).toBe('/api/jobs/a');
  first.flush({});
  await settle();
  const second = deleted();
  expect(second.request.url).toBe('/api/jobs/b');
  second.flush({ error: 'Answer that first' }, { status: 400, statusText: 'Bad Request' });
  await settle();
  await settle();
  expect(page.textContent).toContain('b: Answer that first');
  expect(boxes[1].getAttribute('aria-checked')).toBe('true');
});
