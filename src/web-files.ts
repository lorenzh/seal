import { join } from 'node:path';

/**
 * The browser runs only code that came as a file of this server, and asks no other one. Should text of a
 * stranger ever end up in the page as HTML, it can do nothing.
 */
const POLICY = [
  "default-src 'self'",
  // For the pictures in PDF files.
  "script-src 'self' 'wasm-unsafe-eval'",
  // Angular puts the styles of its components into the page.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // No other site may put the page in a frame and have someone click on it.
  "frame-ancestors 'none'",
].join('; ');

/** Written by `scripts/compress-web.ts`, the smaller one first. */
const COMPRESSED = [
  ['br', '.br'],
  ['gzip', '.gz'],
] as const;

/**
 * Serves the built web interface. Its addresses, like `/spools`, all get the same page. `accepts` is the
 * header `Accept-Encoding` of the request. `opensPage` is whether a browser opens the address as a page.
 */
export async function webFile(
  dir: string,
  pathname: string,
  accepts = '',
  opensPage = false,
): Promise<Response> {
  // The URL parser has resolved `..` already. Encoded ones stay encoded and match no file.
  const file = Bun.file(join(dir, pathname));
  if (pathname !== '/' && (await file.exists())) {
    // Built files carry a hash of their content in the name.
    const hashed = /-[A-Z0-9]{8}\.\w+$/.test(pathname);
    const headers = {
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      Vary: 'Accept-Encoding',
    };
    for (const [encoding, ending] of COMPRESSED) {
      const small = Bun.file(`${file.name}${ending}`);
      if (!takes(accepts, encoding) || !(await small.exists())) continue;
      return new Response(small, {
        headers: { ...headers, 'Content-Type': file.type, 'Content-Encoding': encoding },
      });
    }
    return new Response(file, { headers });
  }
  const page = Bun.file(join(dir, 'index.html'));
  // The name of a profile can end like a file, such as `PLA v1.2`.
  const isFile = /\.\w+$/.test(pathname) && !opensPage;
  if (isFile || !(await page.exists())) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  return new Response(page, {
    headers: {
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': POLICY,
    },
  });
}

/** `br;q=0` means that the browser does not want it. */
function takes(accepts: string, encoding: string): boolean {
  return accepts.split(',').some((entry) => {
    const [name, weight = ''] = entry.split(';').map((part) => part.trim());
    return name === encoding && !/^q=0(\.0*)?$/.test(weight);
  });
}
