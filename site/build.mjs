// Builds the project page into site/dist. No dependencies and no network: `bun site/build.mjs`
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  connects,
  examples,
  features,
  headline,
  installs,
  lead,
  printers,
  questions,
  rules,
  run,
} from './content.mjs';
import { groupDocs, readDocs } from './docs.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const repo = 'https://github.com/lorenzh/seal';
const site = 'https://seal.losoft.dev/';
const title = 'Seal: the 3D printing app for your AI agent (MCP)';

// The page names the version of OrcaSlicer, so it has to follow the Dockerfile.
const orca = /ORCA_VERSION=(\S+)/.exec(readFileSync('../Dockerfile', 'utf8'))?.[1];
for (const [, version] of JSON.stringify(installs).matchAll(/(\d+\.\d+\.\d+)/g))
  if (version !== orca) throw Error(`The page says OrcaSlicer ${version}, not ${orca}`);

const symbols = {
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H4a1 1 0 0 0-1 1v11h2"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  github:
    '<path fill="currentColor" stroke="none" d="M12 .7a11.5 11.5 0 0 0-3.63 22.41c.58.1.79-.25.79-.55v-2.14c-3.2.69-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.69 1.25 3.34.95.1-.74.4-1.25.73-1.53-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.12-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.7 5.4-5.27 5.68.42.36.78 1.06.78 2.14v3.15c0 .31.21.66.8.55A11.5 11.5 0 0 0 12 .7Z"/>',
};
const icon = (name) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`;
const copyButton = (label) =>
  `<button class="copy" type="button" aria-label="${label}">${icon('copy')}<span>Copy</span></button>`;
const shot = (name, alt, width = 390, height = 844) =>
  `<picture class="${name}"><source srcset="shots/${name}-dark.webp" media="(prefers-color-scheme: dark)"><img class="shot" src="shots/${name}.webp" alt="${alt}" loading="lazy" width="${width}" height="${height}"></picture>`;
const command = (name, code, hint = '') =>
  `<div class="command"><strong>${name}</strong><div class="code"><pre tabindex="0" role="region" aria-label="Commands: ${name}"><code>${code}</code></pre>${copyButton(`Copy the commands: ${name}`)}</div>${hint && `<p>${hint}</p>`}</div>`;
const choice = (
  label,
  items,
) => `<div class="choice"><div class="pills" hidden role="group" aria-label="${label}">
${items.map(([name], i) => `<button type="button" aria-pressed="${!i}">${name}</button>`).join('')}</div>
${items.map((item) => command(...item)).join('\n')}</div>`;

/** What all pages share. `root` leads from the page back to the start page. */
const family = (root) =>
  ['Collie', 'Basset', 'Taube', 'Seal'].map((name) => {
    const id = name.toLowerCase();
    const own = name === 'Seal';
    return `<li><a href="${own ? `${root}index.html` : `https://${id}.losoft.dev/`}"${own ? ' aria-current="true"' : ''}><img src="${root}brand/${id}-logo.webp" alt="" width="22" height="22">${name}</a></li>`;
  });
const others = [
  ['collie', 'Collie', 'Your guide for software projects.', 274, 400],
  ['basset', 'Basset', 'Find out whether a skill works.', 359, 400],
  ['taube', 'Taube', 'Use one harness to run the others.', 329, 400],
];

const page = ({ path = '', root = '', name, about, main }) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title>
<meta name="description" content="${about}">
<meta name="theme-color" content="#fbf1e2" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#251c1a" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="${site}${path}">
<meta property="og:type" content="website"><meta property="og:url" content="${site}${path}">
<meta property="og:title" content="${name}"><meta property="og:description" content="${about}">
<meta property="og:image" content="${site}social-preview.png"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1280"><meta property="og:image:height" content="640"><meta property="og:image:alt" content="Seal, a harbor seal with a coral bandana, next to the words: ${headline} The 3D printing app for your AI agent">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${root}brand/icon.png"><link rel="apple-touch-icon" href="${root}brand/apple-touch-icon.png">
<link rel="preload" href="${root}fonts/onest.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}base.css"><link rel="stylesheet" href="${root}style.css"><script defer src="${root}app.js"></script></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
<nav class="p-family" aria-label="Projects by Lorenz Hilpert"><a href="https://losoft.dev/">losoft.dev</a><ul>
${family(root).join('\n')}
</ul></nav>
<header class="head"><div class="p-wrap"><a class="brand" href="${root ? `${root}index.html` : '#top'}"><img src="${root}brand/seal-logo.webp" alt="" width="36" height="36">Seal</a>
<nav id="links" aria-label="Seal"><a href="${root && `${root}index.html`}#features">Features</a><a href="${root && `${root}index.html`}#examples">Examples</a><a href="${root && `${root}index.html`}#control">Control</a><a href="${root && `${root}index.html`}#printers">Printers</a><a href="${root && `${root}index.html`}#install">Install</a><a href="${root}docs/index.html"${root ? ' aria-current="true"' : ''}>Docs</a></nav>
<a class="icon-link" href="${repo}" aria-label="Seal on GitHub">${icon('github')}</a>
<button id="menu" type="button" aria-label="Menu" aria-expanded="false" aria-controls="links">${icon('menu')}</button></div></header>
${main}
<footer class="p-footer"><div class="p-wrap">
<nav aria-label="More about Seal"><a href="${root}docs/index.html">Docs</a><a href="${repo}/issues">Issues</a><a href="${repo}">GitHub</a></nav>
<nav aria-label="Legal"><a href="https://losoft.dev/imprint/">Imprint</a><a href="https://losoft.dev/privacy/">Privacy</a></nav>
<p>By <a href="https://losoft.dev/">Lorenz Hilpert</a>. Open source under the <a href="${repo}/blob/main/LICENSE">MIT license</a>. Not affiliated with OrcaSlicer.</p></div></footer>
<div id="status" role="status" aria-live="polite"></div></body></html>`;

const html = page({
  name: title,
  about: lead,
  main: `<main id="main"><div class="p-hero"><div class="p-wrap">
<div><h1>${headline}</h1>
<p class="p-lead">${lead}</p>
<div class="p-actions"><a class="p-button is-main" href="#install">Install</a><a class="p-button" href="${repo}">Seal on GitHub</a></div>
<a class="built-with" href="https://collie.losoft.dev/"><img src="brand/collie-logo.webp" alt="" width="36" height="36"><span>Built with <strong>Collie</strong></span></a></div>
<div class="p-stage"><img class="p-animal" src="brand/seal.webp" alt="Seal, a harbor seal made of printed layers, with a coral bandana" width="664" height="820">
<div class="p-card"><p class="p-bubble">${run.prompt}</p>
<ul class="p-steps">${run.steps.map(([who, did]) => `<li><b>${who}</b><p>${did}</p></li>`).join('')}</ul></div></div>
</div></div>

<section class="p-wrap section" id="features"><h2>What Seal can do</h2>
<p class="intro">Seal slices with OrcaSlicer, but only through its CLI. The OrcaSlicer app never opens.</p>
<dl class="features">${features.map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`).join('')}</dl></section>

<section class="p-wrap section" id="examples"><h2>What you can ask for</h2>
<div class="examples">${examples
    .map(
      ({ label, prompt, result }) =>
        `<article class="example"><h3>${label}</h3><blockquote>${prompt}</blockquote>${copyButton(`Copy the prompt: ${label}`)}
<div class="came-back"><strong>What happens</strong><p>${result}</p></div></article>`,
    )
    .join('\n')}</div></section>

<section class="p-wrap section" id="control"><div class="split"><div><h2>Only you can start a print</h2>
<p class="intro">An agent sends you a request. You see the part, how long it takes and the camera, if your printer has one. Then you confirm with a passkey, a code or your password.</p>
<dl class="rules">${rules.map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`).join('')}</dl></div>
<div class="phones">${shot('ask', 'A print request in Seal: An AI agent wants to print plant-pot, 1 hour 40 minutes, 38 g of Coral PLA, with two boxes to tick')}</div></div></section>

<section class="p-wrap section"><h2>Look at it before you print</h2>
<p class="intro">Your agent does the slicing. In the browser, on your computer or your phone, you see every layer of the part, how long it takes and which spool it needs. If a nut goes inside, add a pause at that layer.</p>
<div class="screens">${shot('desk', 'Seal on a computer: four sliced parts, the layers of a plant pot and its settings', 1280, 800)}${shot('layers', 'The same plant pot on a phone, with a button to pause at layer 190')}</div></section>

<section class="p-wrap section" id="monitoring"><h2>Get a warning when a print goes wrong</h2><div class="result">
<div><p>Seal can send photos of a running print to a model by <a href="https://typesafe.ai">TypeSafe</a>. If a part comes loose or something else looks wrong, you get a notification. Monitoring is off until you turn it on.</p>
<p>I’ve only tested the emergency pause with my own setup, an Ender-3 V3 KE and its camera. Please keep an eye on your print. If your printer can detect failed prints itself, use that.</p>
<p><a href="docs/monitoring.html">All measurements</a></p></div>
<table><caption>Is a part loose? Measured with three photos on December 30, 2026</caption><thead><tr><th scope="col">What it saw</th><th scope="col">Alarm</th></tr></thead>
<tbody><tr><th scope="row">Loose part pasted in</th><td>6 of 8</td></tr><tr><th scope="row">Good prints</th><td>1 of 262</td></tr></tbody></table></div></section>

<section class="p-wrap section" id="printers"><h2>Printers</h2>
<p class="intro">I only have an Ender-3 V3 KE. I tested the other connections with a simulated printer. If you have one of these, stay next to it for the first print and <a href="docs/printing.html#try-a-connection-on-a-real-printer">tell me what happened</a>.</p>
<ul class="printers">${printers.map(([name, models, tested]) => `<li><strong>${name}</strong><span>${models}</span><b${tested ? ' class="yes"' : ''}>${tested ? 'Printed with it' : 'Only simulated'}</b></li>`).join('')}</ul></section>

<section class="p-wrap section" id="install"><h2>Install</h2>
<p class="intro">You need Docker, or a Linux computer with Bun. Seal only uses the CLI of the OrcaSlicer that is installed on your computer.</p>
${choice('How to install', installs)}
<p class="after">Then open <code>localhost:8765</code> and choose a password. Other devices can’t reach Seal yet. <a href="docs/install.html#open-it-on-your-phone">Open it for your home network</a></p>
<h3 class="next">Connect your agent</h3>
<p class="intro">Your agent uses Seal through MCP, so add it as an MCP server. Your browser opens and asks you if the agent may use it.</p>
${choice('Which agent', connects)}
<p class="after"><a href="docs/connect-an-agent.html">Other agents and keys</a></p></section>

<section class="p-wrap section" id="questions"><h2>Questions</h2><div class="questions">${questions
    .map(([q, a]) => `<details><summary>${q}</summary><p class="answer">${a}</p></details>`)
    .join('')}</div></section>

<section class="p-wrap p-more" aria-labelledby="more"><h2 id="more">My other projects</h2><div class="p-more-grid">
${others.map(([id, name, does, width, height]) => `<a class="p-project ${id}" href="https://${id}.losoft.dev/"><img src="brand/${id}.webp" alt="" loading="lazy" width="${width}" height="${height}"><span><strong>${name}</strong><span>${does}</span></span></a>`).join('\n')}
</div></section></main>`,
});

const docs = readDocs(repo, copyButton);
const groups = groupDocs(docs);
const inDocs = ({ slug, name, about, main }) =>
  page({ path: slug ? `docs/${slug}.html` : 'docs/', root: '../', name, about, main });
const list = (current) =>
  `<nav class="doc-list" aria-label="Docs">${groups
    .map(
      ([name, items]) =>
        `<strong>${name}</strong><ul>${items.map(({ slug, title }) => `<li><a href="${slug}.html"${slug === current ? ' aria-current="page"' : ''}>${title}</a></li>`).join('')}</ul>`,
    )
    .join('')}</nav>`;
const pages = new Map([
  ['index.html', html],
  [
    'docs/index.html',
    inDocs({
      name: 'Seal docs',
      about: 'How to install Seal, print with your AI agent and calibrate your filament.',
      main: `<main id="main" class="p-wrap doc-index"><h1>Docs</h1>
${groups
  .map(
    ([name, items]) =>
      `<section><h2>${name}</h2><ul>${items.map(({ slug, title, about }) => `<li><a href="${slug}.html">${title}</a><p>${about}</p></li>`).join('')}</ul></section>`,
  )
  .join('\n')}</main>`,
    }),
  ],
  ...docs.map(({ slug, title, about, html }, i) => {
    const [before, after] = [docs[i - 1], docs[i + 1]];
    const step = (doc, word) =>
      doc ? `<a href="${doc.slug}.html"><span>${word}</span>${doc.title}</a>` : '<span></span>';
    const main = `<div class="p-wrap doc">${list(slug)}<main id="main"><a class="doc-back" href="index.html">All docs</a>
<article class="prose">${html}</article>
<nav class="doc-steps" aria-label="Previous and next page">${step(before, 'Previous')}${step(after, 'Next')}</nav></main></div>`;
    return [`docs/${slug}.html`, inDocs({ slug, name: `${title} · Seal`, about, main })];
  }),
]);

// Every link between the pages has to lead somewhere, also to a heading.
for (const [path, content] of pages)
  for (const [, href] of content.matchAll(/href="([^"]+)"/g)) {
    const url = new URL(href, `https://seal.invalid/${path}`);
    const target = pages.get(url.pathname.slice(1));
    if (url.host !== 'seal.invalid' || !/\.html$/.test(url.pathname)) continue;
    if (!target || (url.hash && !target.includes(`id="${url.hash.slice(1)}"`)))
      throw Error(`Dead link ${href} in ${path}`);
  }
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/docs', { recursive: true });
for (const file of [
  'brand',
  'fonts',
  'shots',
  'base.css',
  'style.css',
  'app.js',
  'social-preview.png',
])
  cpSync(file, `dist/${file}`, { recursive: true });
for (const [path, content] of pages) writeFileSync(`dist/${path}`, content);

// Search engines read the addresses from the canonical links of the pages.
const addresses = [...pages.values()].map(
  (content) => /rel="canonical" href="([^"]+)"/.exec(content)[1],
);
writeFileSync(
  'dist/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${addresses.map((address) => `<url><loc>${address}</loc></url>`).join('\n')}
</urlset>
`,
);
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`);
