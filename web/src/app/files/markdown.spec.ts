import { SecurityContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DomSanitizer } from '@angular/platform-browser';
import { toHtml } from './markdown';

const show = (text: string) => {
  const box = document.createElement('div');
  box.innerHTML = TestBed.inject(DomSanitizer).sanitize(SecurityContext.HTML, toHtml(text)) ?? '';
  return box;
};

it('formats a document', () => {
  const box = show('# Feet\n\n1. Glue\n2. Wait\n\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |');
  expect(box.querySelector('h1')?.textContent).toBe('Feet');
  expect(box.querySelectorAll('ol li')).toHaveLength(2);
  expect(box.querySelector('ul li')?.textContent).toContain('☑ done');
  expect(box.querySelectorAll('td')).toHaveLength(2);
});

it('runs nothing and loads nothing from other sites', () => {
  const box = show(
    [
      '<script>alert(1)</script>',
      'a <img src=x onerror=alert(1)> b',
      '![a "plan" <b>](https://evil.example/pixel.png)',
      '[bad](javascript:alert(1)) [data](data:text/html,x) [near](/api/files)',
      '<iframe src="https://evil.example"></iframe>',
      '<form action="https://evil.example"><input name=password></form>',
      '[quote](https://ok.example/"onmouseover="alert(1))',
    ].join('\n\n'),
  );
  expect(box.querySelector('script, img, iframe, form, input, b')).toBeNull();
  const all = [...box.querySelectorAll('*')].flatMap((element) => [...element.attributes]);
  expect(all.filter(({ name }) => name.startsWith('on') || name === 'src')).toEqual([]);
  expect(box.textContent).toContain('<script>alert(1)</script>');
  expect([...box.querySelectorAll('a')].every((link) => /^https?:/.test(link.href))).toBe(true);
});

it('opens links to websites outside of the app', () => {
  const link = show('[Glue](https://glue.example/?a=1&b=2)').querySelector('a');
  expect(link?.getAttribute('href')).toBe('https://glue.example/?a=1&b=2');
  expect(link?.target).toBe('_blank');
  expect(link?.rel).toContain('noopener');
});
