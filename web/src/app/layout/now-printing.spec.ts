import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NowPrinting } from './now-printing';

const JOB = '01a2b935-ce53-7357-8795-74b305ab5891';

async function open(state: string, progressPercent: number) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(NowPrinting);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    TestBed.tick();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await settle();
  const status = {
    ...{ state, file: `part-${JOB.slice(-8)}.gcode`, ready: state !== 'printing', progressPercent },
    ...{ secondsLeft: 600, nozzle: { temperature: 210, target: 210 } },
  };
  http.expectOne('/api/printers').flush([{ name: 'Ender', online: true, status }]);
  const print = { jobId: JOB, grams: 5, startedAt: '2026-12-30T10:00:00Z' };
  http.expectOne('/api/spools').flush([
    { id: 'a', name: 'Black', color: '#000000', prints: [] },
    { id: 'b', name: 'Brown', color: '#6b4a35', prints: [print] },
  ]);
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  return page.querySelector('circle[fill="#6b4a35"], circle[fill="#f0786a"]');
}

it('shows the filament of the print in its colour, and less of it with the progress', async () => {
  const early = await open('printing', 10);
  expect(early?.getAttribute('fill')).toBe('#6b4a35');
  TestBed.resetTestingModule();
  const late = await open('printing', 90);
  expect(Number(late?.getAttribute('r'))).toBeLessThan(Number(early?.getAttribute('r')));
});

it('shows a full spool when nothing prints', async () => {
  const spool = await open('idle', 0);
  expect(spool?.getAttribute('fill')).toBe('#f0786a');
  expect(spool?.getAttribute('r')).toBe('154');
});
