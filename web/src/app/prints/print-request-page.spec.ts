import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PrintRequestPage } from './print-request-page';

it('asks again what is on the printer for another request', async () => {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(PrintRequestPage);
  fixture.componentRef.setInput('id', 'a');
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    TestBed.tick();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await settle();
  const asked = {
    ...{ agent: 'Claude', printer: 'Ender', title: 'Part on Ender', state: 'waiting' },
    ...{ jobId: 'j', askedAt: '2026-12-29T10:00:00.000Z', expiresAt: '2026-12-29T10:10:00.000Z' },
  };
  const requests = ['a', 'b'].map((id) => ({ ...asked, id }));
  http.expectOne('/api/security/prints').flush({ requests, prove: ['password'] });
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  const boxes = () => [...page.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  const ticked = () => boxes().map((box) => box.getAttribute('aria-checked'));
  const button = () => page.querySelector('button[type="submit"]') as HTMLButtonElement;
  for (const box of boxes()) box.click();
  await settle();
  expect(ticked()).toEqual(['true', 'true', 'true']);
  expect(button().disabled).toBe(false);

  fixture.componentRef.setInput('id', 'b');
  await settle();
  expect(ticked()).toEqual(['false', 'false', 'false']);
  expect(button().disabled).toBe(true);
});
