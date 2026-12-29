import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FilesPage } from './files-page';

const folder = (id: string, parentId: string | null = null) => ({
  ...{ id, name: id, parentId, path: parentId ? `${parentId} / ${id}` : id },
});
const file = (id: string, folderId: string | null, name = `${id}.stl`) => ({
  ...{ id, name, folderId, kind: name.endsWith('.stl') ? 'model' : 'document' },
  ...{ bytes: 1_500_000, addedAt: '2026-12-27T10:00:00Z' },
});
const LIBRARY = {
  folders: [folder('Lamp'), folder('Feet', 'Lamp')],
  files: [
    file('loose', null),
    file('foot', 'Feet'),
    file('shade', 'Lamp'),
    file('ring', 'Lamp'),
    file('guide', 'Lamp', 'guide.md'),
  ],
};

async function open(shown?: string) {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  const fixture = TestBed.createComponent(FilesPage);
  if (shown) fixture.componentRef.setInput('folder', shown);
  const http = TestBed.inject(HttpTestingController);
  const page: HTMLElement = fixture.nativeElement;
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const button = (text: string) =>
    [...page.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text));
  fixture.detectChanges();
  http.expectOne('/api/files').flush(LIBRARY);
  await settle();
  return { http, page, settle, button };
}

it('shows only what is right in the folder, and counts what is deeper', async () => {
  const root = await open();
  expect(root.page.textContent).toContain('1 folder, 4 files');
  const names = [...root.page.querySelectorAll('.row')].map((row) => row.textContent);
  expect(names).toHaveLength(2);
  expect(names[1]).toContain('loose');
});

it('slices several models together, but not with a document, and moves them', async () => {
  const { http, page, settle, button } = await open('Lamp');
  expect(page.querySelector('h1')?.textContent).toContain('Lamp');
  button('Select')?.click();
  await settle();
  const box = (name: string) =>
    [...page.querySelectorAll<HTMLElement>('[role=checkbox]')].find((b) =>
      b.textContent?.includes(name),
    );
  box('shade')?.click();
  box('ring')?.click();
  await settle();
  const link = [...page.querySelectorAll('a')].find((a) => a.textContent?.includes('Slice'));
  expect(decodeURIComponent(link?.getAttribute('href') ?? '')).toBe(
    '/jobs/new?model=shade,ring&name=shade.stl,ring.stl',
  );
  box('guide')?.click();
  await settle();
  expect(page.textContent).not.toContain('Slice together');

  const select = page.querySelector<HTMLSelectElement>('#move-to');
  if (!select) throw new Error('No place to choose');
  select.value = 'Feet';
  select.dispatchEvent(new Event('change'));
  await settle();
  button('Move')?.click();
  const moved: string[] = [];
  for (let i = 0; i < 3; i++) {
    await settle();
    const call = http.expectOne((r) => r.method === 'PATCH');
    expect(call.request.body).toEqual({ folderId: 'Feet' });
    moved.push(call.request.url);
    call.flush({});
  }
  expect(moved.sort()).toEqual(['/api/files/guide', '/api/files/ring', '/api/files/shade']);
});

it('says what goes with a project before it deletes it', async () => {
  const { http, page, settle, button } = await open('Lamp');
  button('Edit project')?.click();
  await settle();
  const places = [...page.querySelectorAll('#folder-place option')].map((o) =>
    o.textContent?.trim(),
  );
  expect(places).toEqual(['Nothing, it is a project']);
  button('Delete project')?.click();
  await settle();
  expect(page.textContent).toContain('Delete Lamp with 1 folder and 4 files?');
  http.expectNone((r) => r.method === 'DELETE');
});
