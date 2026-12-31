// The texts of the page. Everything here has to be true for the version on `main`.
export const headline = 'Let your AI agent slice, print and calibrate.';
export const lead =
  'Seal is an MCP server for your 3D printer. Your AI agent slices the model, asks you before it prints and helps you calibrate your filament from photos. Seal runs on your own computer.';

// How a print goes. The time and the filament are from the laptop stand of December 28, 2026.
export const run = {
  prompt: 'Print the laptop stand in white PLA.',
  steps: [
    [
      'Your agent',
      'Slices the stand with your profile for white PLA. The print takes 11 hours and 359 g of filament.',
    ],
    ['Seal', 'Shows you the part on your phone and asks if it may print.'],
    ['You', 'Confirm it, and the printer starts.'],
  ],
};

export const features = [
  [
    'Slice',
    'Put several parts on one plate, turn or scale them, and change infill, support or speed for a single print.',
  ],
  [
    'Print',
    'Your agent asks you first. Your phone also tells you when a print is finished or failed.',
  ],
  [
    'Calibrate',
    'Find the temperature, pressure advance and flow of a filament with three test prints.',
  ],
  [
    'Spools',
    'Seal subtracts the filament of each print. If there isn’t enough left, the print doesn’t start.',
  ],
  [
    'Profiles',
    'Every change is a Git commit with its reason. All your agents slice with the same profiles.',
  ],
  [
    'Projects',
    'Keep the models of a project with their build instructions. Your agent can read and write those.',
  ],
];

export const examples = [
  {
    label: 'Slice',
    prompt: 'Slice this bracket with 40% infill. Pause at 12 mm so I can put a nut in.',
    result:
      'Your agent slices the bracket and tells you how long it takes and how much filament it needs. The printer stops at 12 mm and waits for you.',
  },
  {
    label: 'Calibrate',
    prompt: 'Calibrate my new PLA with me.',
    result:
      'Your agent slices the first test. You print it and send a photo. The agent reads the value from it, saves it in the profile and goes on with the next test.',
  },
  {
    label: 'Add spools',
    prompt: 'Here are photos of my spools. Read the labels and add them.',
    result:
      'Your agent reads the brand, the material and the color from the labels. If it can’t see one of them, it asks you.',
  },
];

export const rules = [
  ['Request', 'It’s valid for one print and for 30 minutes.'],
  ['Pause', 'Agents have to ask for that too, unless you allow the emergency pause for a print.'],
  ['Delete', 'Agents can’t delete anything until you turn that on.'],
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

export const questions = [
  [
    'Which agents work with it?',
    'Agents that can use an MCP server over HTTP. They sign in through your browser, or you give them a key. <a href="docs/connect-an-agent.html">Connecting an agent</a>',
  ],
  [
    'Can an agent start my printer?',
    'No, it can only ask you. If you allow the emergency pause for a print, it can pause that print without asking. It can’t resume it.',
  ],
  [
    'Which slicer does it use?',
    'OrcaSlicer, but only through its CLI. It’s installed on your own computer, Seal doesn’t include it. You download it yourself, or the Docker build does. I’m not affiliated with OrcaSlicer, which has its own license, the AGPL-3.0.',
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
    'Yes, with a proxy with HTTPS in front of it. <a href="docs/https.html">Setting up the proxy</a>',
  ],
];
