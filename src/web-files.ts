import { join } from 'node:path';

/** Serves the built web interface. Its addresses, like `/spools`, all get the same page. */
export async function webFile(dir: string, pathname: string): Promise<Response> {
  // The URL parser has resolved `..` already. Encoded ones stay encoded and match no file.
  const file = Bun.file(join(dir, pathname));
  if (pathname !== '/' && (await file.exists())) {
    // Built files carry a hash of their content in the name.
    const hashed = /-[A-Z0-9]{8}\.\w+$/.test(pathname);
    return new Response(file, {
      headers: { 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' },
    });
  }
  const page = Bun.file(join(dir, 'index.html'));
  if (/\.\w+$/.test(pathname) || !(await page.exists())) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  return new Response(page, {
    headers: {
      'Cache-Control': 'no-cache',
      // No other site may put the page in a frame and have someone click on it.
      'Content-Security-Policy': "frame-ancestors 'none'",
    },
  });
}
