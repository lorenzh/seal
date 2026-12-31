# Project page

Run `bun site/build.mjs` in the root of the repository and open `site/dist/index.html`. It needs no dependencies and no
network. The build checks the links inside the page and that it names the same version of OrcaSlicer as the `Dockerfile`.

- The texts are in `content.mjs` and `build.mjs`. The prompts are examples. Every number comes from a real print or from
  `docs/`.
- `base.css` is the look shared with Collie, Basset and Taube. It is a copy of `.vitepress/theme/base/base.css` in
  lorenzh/taube-site, so change them together. What only Seal needs is in `style.css`.
- `docs.mjs` turns `docs/guides/` and most of `docs/` into the pages under `/docs/`, and holds their order. The guides say
  what to click, so change them together with the web interface. The build fails when a link or a picture is missing.
- `shots/guides/` has every picture four times: `-desktop` (1280 × 800) and `-phone` (390 × 844), each also `-dark`.
- `shots/` shows the web interface with the simulated printer of `bun run dev`. Never use a picture of a real camera or
  real data here.
- The build also writes `sitemap.xml` with all pages, and `robots.txt`.
- `social-preview.png` is a screenshot of `social-preview.html` at 1280 × 640.

`.github/workflows/pages.yml` builds the page for every pull request and publishes it from `main`, but only when the
repository is public.
