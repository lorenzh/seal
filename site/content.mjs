// The texts of the page. Everything here has to be true for the version on `main`.
export const headline = 'Print what your coding agent designs.';
export const lead =
  'With Seal, Claude Code or Codex can slice a model and ask you to print it. You start the print on your phone. Seal runs on your own computer.';

// A real print from December 28, 2026. The request was German.
export const run = {
  prompt: 'Can you make the outside fuzzy? […] But only the side facing out.',
  steps: [
    ['Claude', 'Sliced it again and checked that the cable openings stay smooth.'],
    [
      'Seal',
      'Sent a request to my phone, which was on Do Not Disturb. 11 hours, 359 g of filament.',
    ],
    ['Me', 'Started the print at 9:50 pm.'],
  ],
  source: 'The stand for my laptop, on December 28. I asked in German.',
};

export const examples = [
  {
    label: 'Add spools',
    prompt: 'Here are photos of my spools. Read the labels and add them.',
    result:
      'Claude read nine labels and added seven spools. It couldn’t see the color of the other two and asked me.',
  },
  {
    label: 'Calibrate a filament',
    prompt: 'This is a photo of the pressure advance test. Which value is right?',
    result:
      'The corner was sharpest between 16 and 20 mm. Claude saved 0.038, before that it was 0.048.',
  },
  {
    label: 'Clean up',
    prompt: 'Can you clean up my jobs a bit?',
    result:
      'Agents aren’t allowed to delete. I got a list of four jobs I’d never printed, with a reason for each.',
  },
];

export const rules = [
  ['Request', 'It’s valid for one print and for 30 minutes.'],
  ['Pause', 'Agents have to ask for that too, unless you allow the emergency pause for a print.'],
  ['Delete', 'Agents can’t delete models, jobs or spools.'],
  ['Tools', 'You can switch off each tool that agents get.'],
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
    'This downloads OrcaSlicer 2.5.5 and builds the image on your computer.',
  ],
  [
    'Without Docker',
    `${clone}\nbun run setup ~/Downloads/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.5.AppImage\nbun start`,
    'You need Linux on x86-64, Bun, Git and the AppImage of <a href="https://github.com/OrcaSlicer/OrcaSlicer/releases/tag/v2.5.5">OrcaSlicer 2.5.5</a>. Seal makes its own copy, so the OrcaSlicer you already use stays as it is.',
  ],
];
export const connects = [
  ['Claude Code', 'claude mcp add --scope user --transport http seal http://localhost:8765/mcp'],
  ['Codex', 'codex mcp add seal --url http://localhost:8765/mcp'],
];

export const questions = (repo) => [
  [
    'Can an agent start my printer?',
    'No, it can only ask you. If you allow the emergency pause for a print, it can pause that print without asking. It can’t resume it.',
  ],
  [
    'Which slicer does it use?',
    'The CLI of OrcaSlicer, installed on your own computer. Seal doesn’t include it. You download it yourself, or the Docker build does. I’m not affiliated with OrcaSlicer, which has its own license, the AGPL-3.0.',
  ],
  [
    'Does anything leave my home?',
    'Your agent sees the models, profiles and photos it opens. Notifications go through the push service of your browser. Photos go to TypeSafe only if you turn on monitoring. Everything else stays on your computer.',
  ],
  [
    'Does it run on a Mac or on Windows?',
    'I’ve only tried Linux. Without Docker, it won’t run on anything else.',
  ],
  [
    'Can I use it when I’m not at home?',
    `Yes, with a proxy with HTTPS in front of it. <a href="${repo}/blob/main/docs/login.md">Setting up the proxy</a>`,
  ],
];
