import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Seal } from '../api/seal';
import type { Printer } from '../api/types';
import { routes } from '../app.routes';
import { PrinterPage } from '../printer/printer-page';
import { PrintersPage } from './printers-page';

const PLATE = 'Textured PEI Plate';
const OFF: Printer = {
  ...{ name: 'Old one', profile: 'Machine B', plate: PLATE },
  ...{ online: false, problem: 'The printer does not answer' },
};

function open<T>(component: Type<T>, list: Printer[], known = true) {
  const printers = Object.assign(signal(list), { known: signal(known) });
  const seal = {
    printers,
    waitingPrints: signal([]),
    waitingControls: signal([]),
    heaters: signal([]),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Seal, useValue: seal }],
  });
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  return {
    text: page.textContent ?? '',
    links: [...page.querySelectorAll('a')].map((a) => a.getAttribute('href')),
  };
}

test('A printer that is off can be set up too', () => {
  const page = open(PrintersPage, [OFF, { ...OFF, name: 'Second' }]);
  expect(page.text).toContain('Not reachable');
  expect(page.links).toContain('/settings/printers/Old%20one/edit');
  expect(page.links).toContain('/settings/printers/Second/edit');
  expect(page.links).toContain('/settings/printers/new');
});

test('Without a printer, the Printers page leads to the form', () => {
  expect(open(PrinterPage, []).links).toEqual(['/settings/printers/new']);
});

test('It offers no new printer before it knows that there is none', () => {
  expect(open(PrinterPage, [], false).links).toEqual([]);
});

test('With a printer, the Printers page leads to its settings only', () => {
  const { links } = open(PrinterPage, [OFF]);
  expect(links).toContain('/settings/printers/Old%20one/edit');
  expect(links).not.toContain('/settings/printers/new');
});

test('The old addresses still lead to the form', async () => {
  const old = routes.filter((route) => route.redirectTo !== undefined);
  TestBed.configureTestingModule({
    providers: [provideRouter([...old, { path: '**', children: [] }])],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/printer/new');
  expect(TestBed.inject(Router).url).toBe('/settings/printers/new');
  await harness.navigateByUrl('/printer/Old%20one/edit');
  expect(TestBed.inject(Router).url).toBe('/settings/printers/Old%20one/edit');
});
