// Turns the Markdown files in `docs/` into pages. They stay readable on GitHub, so the order and the groups are here.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

// Each page with what the overview says about it.
const groups = [
  [
    'Start',
    [
      ['guides/install', 'With or without Docker, and how to open it on your phone.'],
      ['guides/connect-an-agent', 'Let your AI agent use Seal, by signing in or with a key.'],
      ['guides/add-a-printer', 'Choose the connection, test it and set the build plate.'],
      ['guides/first-print', 'Add a spool, slice a part and confirm the print.'],
    ],
  ],
  [
    'Print',
    [
      ['guides/spools-and-profiles', 'Correct a spool, change a profile or bring your own.'],
      ['guides/calibrate', 'Find temperature, pressure advance and flow with test prints.'],
      ['guides/change-one-print', 'Set infill, support, speed and pauses for one print.'],
      ['guides/files-and-projects', 'Keep the models of a project with their instructions.'],
    ],
  ],
  [
    'While it prints',
    [
      ['guides/watch-a-print', 'Emergency pause and print monitoring.'],
      ['guides/cameras', 'Watch a printer with a webcam, or from several sides.'],
      ['guides/notifications', 'Hear about requests, finished prints and problems.'],
    ],
  ],
  [
    'Set up',
    [
      ['guides/https', 'Put a proxy with HTTPS in front of Seal and protect your login.'],
      ['guides/agent-tools', 'Turn tools on or off, also the ones for deleting.'],
      ['guides/update-and-backup', 'Get a new version and keep your data safe.'],
      ['guides/troubleshooting', 'What the messages mean and what helps.'],
    ],
  ],
  [
    'How Seal works',
    [
      ['printing', 'How it talks to each printer, and what was tested on a real one.'],
      ['slicing', 'How it uses the CLI of OrcaSlicer.'],
      ['calibration', 'What the three tests print and change.'],
      ['camera', 'Which cameras work, and what stays secret.'],
      ['monitoring', 'The questions it asks about a photo, and all measurements.'],
      ['login', 'Who may do what, and how the login is protected.'],
      ['backup', 'A backup without secrets, and how to restore it.'],
      ['without-docker', 'Libraries, starting with the computer and updates.'],
    ],
  ],
];
const abouts = new Map(
  groups.flatMap(([, items]) => items.map(([path, about]) => [`docs/${path}.md`, about])),
);
const files = [...abouts.keys()];
const slugOf = (file) => file.split('/').at(-1).replace('.md', '');
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Reads all pages. `repo` is where links lead that have no page here. */
export function readDocs(repo, copyButton) {
  const link = (from, href) => {
    if (/^(https?:|#|mailto:)/.test(href)) return href;
    const [path, anchor] = href.split('#');
    const file = normalize(join(dirname(from), path));
    if (!existsSync(`../${file}`)) throw Error(`${from} links to ${href}, which does not exist`);
    const target = files.includes(file) ? `${slugOf(file)}.html` : `${repo}/blob/main/${file}`;
    return anchor ? `${target}#${anchor}` : target;
  };
  const picture = (from, tag) => {
    const file = /site\/shots\/guides\/([\w-]+)-(desktop|phone)\.webp/.exec(tag);
    const alt = /alt="([^"]+)"/.exec(tag)?.[1];
    if (!file || !alt) throw Error(`${from} has a picture without a file or a text: ${tag}`);
    const [, name, size] = file;
    for (const theme of ['', '-dark'])
      if (!existsSync(`shots/guides/${name}-${size}${theme}.webp`))
        throw Error(`There is no picture ${name}-${size}${theme}`);
    const [width, height] = size === 'phone' ? [390, 844] : [1280, 800];
    const src = `../shots/guides/${name}-${size}`;
    return `<a class="view is-${size}" href="${src}.webp"><picture><source srcset="${src}-dark.webp" media="(prefers-color-scheme: dark)"><img class="shot" src="${src}.webp" alt="${alt}" loading="lazy" width="${width}" height="${height}"></picture></a>`;
  };
  return files.map((file) => {
    const html = Bun.markdown
      .html(readFileSync(`../${file}`, 'utf8'), { headings: { ids: true } })
      .replace(/href="([^"]+)"/g, (_, href) => `href="${link(file, href)}"`)
      .replace(/<p>\s*((?:<img[^>]+>\s*)+)<\/p>/g, (_, images) => {
        const views = images.match(/<img[^>]+>/g).map((tag) => picture(file, tag));
        return `<div class="views">${views.join('')}</div>`;
      })
      .replace(
        /<pre>([\s\S]*?)<\/pre>/g,
        (_, code) =>
          `<div class="code"><pre tabindex="0" role="region" aria-label="Code">${code}</pre>${copyButton('Copy')}</div>`,
      )
      .replace(
        /<table>[\s\S]*?<\/table>/g,
        (table) =>
          `<div class="table" tabindex="0" role="region" aria-label="Table">${table.replaceAll('<th>', '<th scope="col">')}</div>`,
      );
    const title = plain(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '');
    if (!title) throw Error(`${file} needs a title`);
    return { file, slug: slugOf(file), title, about: abouts.get(file), html };
  });
}

/** The groups with their pages, for the list at the side and the overview. */
export function groupDocs(docs) {
  return groups.map(([name, items]) => [
    name,
    items.map(([path]) => docs.find(({ file }) => file === `docs/${path}.md`)),
  ]);
}
