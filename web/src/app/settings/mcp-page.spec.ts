import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuardChoice } from '../printer/guard-choice';
import { McpPage } from './mcp-page';

const tools = (pause: boolean) => [
  {
    topic: 'Prints',
    tools: [
      { name: 'start_print', about: 'Ask you to start a print', on: true },
      { name: 'emergency_pause', about: 'Pause a print at once', on: pause },
    ],
  },
  { topic: 'Help', tools: [{ name: 'read_guide', about: 'Read a guide', on: true }] },
];

async function open(
  component: typeof McpPage | typeof GuardChoice,
  pause: boolean,
  checks = false,
) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent<McpPage | GuardChoice>(component);
  const http = TestBed.inject(HttpTestingController);
  TestBed.tick();
  http
    .expectOne('/api/settings')
    .flush({ tools: tools(pause), monitoring: { on: checks, pauseFor: ['loose'] } });
  await new Promise((done) => setTimeout(done));
  fixture.detectChanges();
  const page = fixture.nativeElement as HTMLElement;
  const sent = async () => {
    // What is being saved waits for its turn.
    await new Promise((done) => setTimeout(done));
    return http.expectOne({ method: 'PATCH', url: '/api/settings' }).request.body;
  };
  return { page, sent };
}

it('turns one tool off', async () => {
  const { page, sent } = await open(McpPage, true);
  const label = [...page.querySelectorAll('label')].find((l) =>
    l.textContent?.includes('start_print'),
  );
  label?.querySelector<HTMLElement>('[role=checkbox]')?.click();
  expect(await sent()).toEqual({ tools: { start_print: false } });
});

it('turns a whole topic on when one of its tools is off', async () => {
  const { page, sent } = await open(McpPage, false);
  // A topic with one tool needs no button.
  expect(page.querySelectorAll('section button[hlmbtn]')).toHaveLength(1);
  page.querySelector<HTMLElement>('section button[hlmbtn]')?.click();
  expect(await sent()).toEqual({ tools: { start_print: true, emergency_pause: true } });
});

it('says that the emergency pause does nothing without its tool', async () => {
  expect((await open(GuardChoice, false)).page.textContent).toContain('Does nothing now');
  TestBed.resetTestingModule();
  expect((await open(GuardChoice, false, true)).page.textContent).toContain(
    'The print monitoring may pause',
  );
  TestBed.resetTestingModule();
  expect((await open(GuardChoice, true)).page.textContent).toContain('Agents may pause');
});
