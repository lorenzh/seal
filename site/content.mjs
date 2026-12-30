// The texts of the page. Everything here has to be true for the version on `main`.
export const headline = 'Your agent slices. You start the print.';
export const lead =
  'Seal is a home for OrcaSlicer on your own computer. Claude Code, Codex and other agents use it over MCP, and you open it on your phone.';

// A real print from December 28, 2026. The request was German.
export const run = {
  prompt: 'Can you make the outside fuzzy? […] But only the side facing out.',
  steps: [
    ['Claude', 'Sliced it again and checked the toolpaths. The cable openings stay smooth.'],
    ['Seal', 'Asked me on my phone: 11 hours, 359 g of Cotton White.'],
    ['Me', 'Looked at the plate through the camera and said yes.'],
  ],
  source: 'The stand for my laptop, asked in German. It turned out well.',
};

export const examples = [
  {
    label: 'Add your spools',
    prompt: 'Here are photos of my spools. Read the labels and add them.',
    result:
      'Nine photos became seven spools and four filament profiles. For two more it couldn’t make out the color, so it asked me.',
  },
  {
    label: 'Calibrate a filament',
    prompt: 'This is a photo of the pressure advance test. Which value is right?',
    result:
      'The corner was sharpest between 16 and 20 mm. It saved 0.038 instead of 0.048, together with the photo.',
  },
  {
    label: 'Tidy up',
    prompt: 'Can you clean up my jobs a bit?',
    result:
      'It can’t, because only I can delete. So it gave me a list of four jobs that I never printed, with a reason for each.',
  },
];

export const rules = [
  ['Start', 'An agent can only ask. You confirm with a passkey, a code or your password.'],
  ['Stop', 'You can always pause and stop. An agent has to ask for that too.'],
  ['Delete', 'Agents never delete a model, a job or a spool.'],
  ['Tools', 'You choose which tools they get. All are on at first.'],
];

export const printers = [
  ['Creality', 'Ender-3 V3 KE with its stock firmware', true],
  ['Klipper with Moonraker', 'Voron, Sovol, Qidi, rooted Creality and others'],
  ['PrusaLink', 'MK4, MINI, XL, CORE One, MK3 with PrusaLink'],
  ['Bambu Lab', 'A1, A1 mini, A2L, P1P, P1S, P2S, X1, H2S in Developer Mode'],
  ['Elegoo and OpenCentauri', 'Centauri Carbon, not the Carbon 2'],
];

const clone = 'git clone https://github.com/lorenzh/seal.git\ncd seal';
export const installs = [
  [
    'With Docker',
    `${clone}\nmkdir -p data\ndocker compose up -d --build`,
    'Your computer builds the image itself and downloads OrcaSlicer 2.5.5 for it. There’s no finished image.',
  ],
  [
    'Without Docker',
    `${clone}\nbun run setup ~/Downloads/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.5.AppImage\nbun start`,
    'For Linux on x86-64. You need Bun, Git and the AppImage of <a href="https://github.com/OrcaSlicer/OrcaSlicer/releases/tag/v2.5.5">OrcaSlicer 2.5.5</a>. The OrcaSlicer you already use stays as it is.',
  ],
];
export const connects = [
  ['Claude Code', 'claude mcp add --scope user --transport http seal http://localhost:8765/mcp'],
  ['Codex', 'codex mcp add seal --url http://localhost:8765/mcp'],
];

export const questions = (repo) => [
  [
    'Can an agent start my printer?',
    'No. It can ask, and the request is good for that one print and for 30 minutes. There’s one thing it may do alone, and only if you tick it for a print: pause it in an emergency.',
  ],
  [
    'Does it belong to OrcaSlicer?',
    'No. Seal is an independent project and not affiliated with OrcaSlicer. It runs OrcaSlicer to slice, but doesn’t bring it along. OrcaSlicer has its own license, the AGPL-3.0.',
  ],
  [
    'What leaves my home?',
    'Your models, profiles and spools stay on your computer. An agent sees what it reads through Seal. Notifications go through the push service of your browser. If you turn on print monitoring, photos of the print go to TypeSafe.',
  ],
  [
    'Does it run on a Mac or on Windows?',
    'I run it on Linux and haven’t tried anything else. Without Docker it only works on Linux.',
  ],
  [
    'Can I open it when I’m not at home?',
    `Yes, behind a proxy with HTTPS. Then you can also install it as an app and get notifications. <a href="${repo}/blob/main/docs/login.md">How to set it up</a>`,
  ],
];
