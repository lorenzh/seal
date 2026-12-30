// Builds the project page into site/dist. No dependencies and no network: `bun site/build.mjs`
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  connects,
  examples,
  headline,
  installs,
  lead,
  printers,
  questions,
  rules,
  run,
} from './content.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const repo = 'https://github.com/lorenzh/seal';
const site = 'https://seal.losoft.dev/';
const title = 'Seal: print what your coding agent designs';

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

const family = ['Collie', 'Basset', 'Taube', 'Seal'].map((name) => {
  const id = name.toLowerCase();
  const own = name === 'Seal';
  return `<li><a href="${own ? 'index.html' : `https://${id}.losoft.dev/`}"${own ? ' aria-current="true"' : ''}><img src="brand/${id}-logo.webp" alt="" width="22" height="22">${name}</a></li>`;
});
const others = [
  ['collie', 'Collie', 'Your guide for software projects.', 274, 400],
  ['basset', 'Basset', 'Find out whether a skill works.', 359, 400],
  ['taube', 'Taube', 'Use one harness to run the others.', 329, 400],
];

const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${lead}">
<meta name="theme-color" content="#fbf1e2" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#251c1a" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="${site}">
<meta property="og:type" content="website"><meta property="og:url" content="${site}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${lead}">
<meta property="og:image" content="${site}social-preview.png"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1280"><meta property="og:image:height" content="640"><meta property="og:image:alt" content="Seal, a harbor seal with a coral bandana, next to the words: ${headline}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="brand/icon.png"><link rel="apple-touch-icon" href="brand/apple-touch-icon.png">
<link rel="preload" href="fonts/onest.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="base.css"><link rel="stylesheet" href="style.css"><script defer src="app.js"></script></head>
<body id="top"><a class="skip" href="#main">Skip to content</a>
<nav class="p-family" aria-label="Projects by Lorenz Hilpert"><a href="https://losoft.dev/">losoft.dev</a><ul>
${family.join('\n')}
</ul></nav>
<header class="head"><div class="p-wrap"><a class="brand" href="#top"><img src="brand/seal-logo.webp" alt="" width="36" height="36">Seal</a>
<nav id="links" aria-label="Seal"><a href="#examples">Examples</a><a href="#control">Control</a><a href="#printers">Printers</a><a href="#install">Install</a></nav>
<a class="icon-link" href="${repo}" aria-label="Seal on GitHub">${icon('github')}</a>
<button id="menu" type="button" aria-label="Menu" aria-expanded="false" aria-controls="links">${icon('menu')}</button></div></header>
<main id="main"><div class="p-hero"><div class="p-wrap">
<div><h1>${headline}</h1>
<p class="p-lead">${lead}</p>
<div class="p-actions"><a class="p-button is-main" href="#install">Install</a><a class="p-button" href="${repo}">Seal on GitHub</a></div></div>
<div class="p-stage"><img class="p-animal" src="brand/seal.webp" alt="Seal, a harbor seal made of printed layers, with a coral bandana" width="664" height="820">
<div class="p-card"><p class="p-bubble">${run.prompt}</p>
<ul class="p-steps">${run.steps.map(([who, did]) => `<li><b>${who}</b><p>${did}</p></li>`).join('')}</ul>
<p class="p-source">${run.source}</p></div></div>
</div></div>

<section class="p-wrap section story"><h2>I was copying profiles by hand</h2>
<p>Whenever I changed a slicer profile, I had to copy it to my other computers. Now all profiles are on one computer at home, and every change is a Git commit.</p>
<p>Claude Code and Codex slice with the same profiles as I do. When Claude designs a part for me, I can print it without opening a slicer.</p></section>

<section class="p-wrap section" id="examples"><h2>What I asked for</h2>
<p class="intro">These are from my first two days with Seal. I’ve translated and shortened the prompts.</p>
<div class="examples">${examples
  .map(
    ({ label, prompt, result }) =>
      `<article class="example"><h3>${label}</h3><blockquote>${prompt}</blockquote>${copyButton(`Copy the prompt: ${label}`)}
<div class="came-back"><strong>What came back</strong><p>${result}</p></div></article>`,
  )
  .join('\n')}</div></section>

<section class="p-wrap section" id="control"><div class="split"><div><h2>Only you can start a print</h2>
<p class="intro">An agent sends you a request. You see the part, how long it takes and the camera, if your printer has one. Then you confirm with a passkey, a code or your password.</p>
<dl class="rules">${rules.map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`).join('')}</dl></div>
<div class="phones">${shot('ask', 'A print request in Seal: Claude wants to print plant-pot, 1 hour 40 minutes, 38 g of Coral PLA, with two boxes to tick')}</div></div></section>

<section class="p-wrap section"><h2>Look at it before you print</h2>
<p class="intro">Your agent does the slicing. In the browser, on your computer or your phone, you see every layer of the part, how long it takes and which spool it needs. If a nut goes inside, add a pause at that layer.</p>
<div class="screens">${shot('desk', 'Seal on a computer: four sliced parts, the layers of a plant pot and its settings', 1280, 800)}${shot('layers', 'The same plant pot on a phone, with a button to pause at layer 190')}</div>
<p class="after">Seal subtracts the filament of each print from the spool. If there isn’t enough left, the print doesn’t start.</p></section>

<section class="p-wrap section" id="monitoring"><h2>Monitoring missed the one real problem</h2><div class="result">
<div><p>I had to stop a print because the parts came off the plate. The blob almost destroyed my hotend. Now Seal can send photos of a print to a model by <a href="https://typesafe.ai">TypeSafe</a>, and I get a notification if something looks wrong.</p>
<p>To test it, I pasted loose parts into photos of good prints. The only real problem since then was a strand that stuck up from a part. The model missed it. Monitoring is off until you turn it on.</p>
<p><a href="${repo}/blob/main/docs/monitoring.md">All measurements</a></p></div>
<table><caption>Is a part loose? Measured on December 30, 2026</caption><thead><tr><th scope="col">What it saw</th><th scope="col">Alarm</th></tr></thead>
<tbody><tr><th scope="row">Loose part pasted in</th><td>7 of 8</td></tr><tr><th scope="row">Good prints</th><td>0 of 39</td></tr></tbody></table></div></section>

<section class="p-wrap section" id="printers"><h2>Printers</h2>
<p class="intro">I only have an Ender-3 V3 KE. I tested the other connections with a simulated printer. If you have one of these, stay next to it for the first print and <a href="${repo}/blob/main/docs/printing.md#try-a-connection-on-a-real-printer">tell me what happened</a>.</p>
<ul class="printers">${printers.map(([name, models, tested]) => `<li><strong>${name}</strong><span>${models}</span><b${tested ? ' class="yes"' : ''}>${tested ? 'Printed with it' : 'Only simulated'}</b></li>`).join('')}</ul></section>

<section class="p-wrap section" id="install"><h2>Install</h2>
<p class="intro">You need Docker, or a Linux computer with Bun. Seal slices with the CLI of OrcaSlicer that is installed on your computer.</p>
${choice('How to install', installs)}
<p class="after">Then open <code>localhost:8765</code> and choose a password. Other devices can’t reach Seal yet. <a href="${repo}#run-it">Open it for your home network</a></p>
<h3 class="next">Connect your agent</h3>
<p class="intro">Your browser opens and asks you if the agent may use Seal.</p>
${choice('Which agent', connects)}
<p class="after"><a href="${repo}#connect-an-agent">Other agents and keys</a></p></section>

<section class="p-wrap section" id="questions"><h2>Questions</h2><div class="questions">${questions(
  repo,
)
  .map(([q, a]) => `<details><summary>${q}</summary><p class="answer">${a}</p></details>`)
  .join('')}</div></section>

<section class="p-wrap p-more" aria-labelledby="more"><h2 id="more">My other projects</h2><div class="p-more-grid">
${others.map(([id, name, does, width, height]) => `<a class="p-project ${id}" href="https://${id}.losoft.dev/"><img src="brand/${id}.webp" alt="" loading="lazy" width="${width}" height="${height}"><span><strong>${name}</strong><span>${does}</span></span></a>`).join('\n')}
</div></section></main>
<footer class="p-footer"><div class="p-wrap">
<nav aria-label="More about Seal"><a href="${repo}/tree/main/docs">Docs</a><a href="${repo}/issues">Issues</a><a href="${repo}">GitHub</a></nav>
<nav aria-label="Legal"><a href="https://losoft.dev/imprint/">Imprint</a><a href="https://losoft.dev/privacy/">Privacy</a></nav>
<p>By <a href="https://losoft.dev/">Lorenz Hilpert</a>. Open source under the <a href="${repo}/blob/main/LICENSE">MIT license</a>. Not affiliated with OrcaSlicer.</p></div></footer>
<div id="status" role="status" aria-live="polite"></div></body></html>`;

for (const [, id] of html.matchAll(/href="#([^"]+)"/g))
  if (!html.includes(`id="${id}"`)) throw Error(`Dead link #${id}`);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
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
writeFileSync('dist/index.html', html);
