import { BambuPrinter } from './bambu.ts';
import { CrealityPrinter } from './creality.ts';
import { ElegooPrinter } from './elegoo.ts';
import { MOONRAKER_PORT, MoonrakerPrinter } from './moonraker.ts';
import type { Printer } from './printer.ts';
import { PrusaLinkPrinter } from './prusalink.ts';

export const CONNECTIONS = ['creality', 'moonraker', 'prusalink', 'bambu', 'elegoo'] as const;
export type Connection = (typeof CONNECTIONS)[number];

/** What it takes to talk to one printer. */
export type Access = {
  connection: Connection;
  host: string;
  /** API key, password or access code. */
  secret?: string | null;
  serial?: string | null;
};

export type ConnectionInfo = {
  id: Connection;
  name: string;
  /** For which printers it is meant. */
  printers: string;
  /**
   * The printers where someone tried upload, start, pause and resume for real. Everything else is
   * written after documentation and other programs. Add yours when it works.
   */
  testedWith: string[];
  /** What the owner has to enter besides the address. */
  secret?: { name: string; required: boolean; help: string };
  serial?: { help: string };
  /** Set when another port than the usual one may follow the address. */
  port?: number;
  canMove: boolean;
  canHeat: boolean;
  /** Finds the machine profiles to choose from. */
  machines: string;
};

export const CONNECTION_INFO: Record<Connection, Omit<ConnectionInfo, 'id'>> = {
  creality: {
    name: 'Creality',
    printers: 'Ender-3 V3 KE with its own firmware',
    testedWith: ['Ender-3 V3 KE'],
    canMove: true,
    canHeat: true,
    machines: 'Ender-3 V3 KE',
  },
  moonraker: {
    name: 'Klipper with Moonraker',
    printers: 'Voron, Sovol, Qidi, rooted Creality and others with Mainsail or Fluidd',
    testedWith: [],
    secret: {
      name: 'API key',
      required: false,
      help: 'Only when Moonraker asks for one. Mainsail and Fluidd show it in their settings.',
    },
    port: MOONRAKER_PORT,
    canMove: true,
    canHeat: false,
    machines: '',
  },
  prusalink: {
    name: 'PrusaLink',
    printers: 'Prusa MK4, MINI, XL, CORE One and MK3 with PrusaLink',
    testedWith: [],
    secret: {
      name: 'Password',
      required: true,
      help: 'The printer shows it under Settings, Network, PrusaLink.',
    },
    port: 80,
    canMove: false,
    canHeat: false,
    machines: 'Prusa',
  },
  bambu: {
    name: 'Bambu Lab',
    printers: 'A1, A1 mini, A2L, P1P, P1S, P2S, X1 and H2S, in Developer Mode',
    testedWith: [],
    secret: {
      name: 'Access code',
      required: true,
      help: 'The printer shows it in its network settings. Switch on LAN Only Mode and Developer Mode there.',
    },
    serial: { help: 'The printer shows it under Settings, Device.' },
    canMove: false,
    canHeat: false,
    machines: 'Bambu Lab',
  },
  elegoo: {
    name: 'Elegoo and OpenCentauri',
    printers: 'Centauri Carbon, also with OpenCentauri. Not the Centauri Carbon 2',
    testedWith: [],
    canMove: false,
    canHeat: false,
    machines: 'Elegoo Centauri Carbon',
  },
};

export function openPrinter({ connection, host, secret, serial }: Access): Printer {
  switch (connection) {
    case 'creality':
      return new CrealityPrinter(host);
    case 'moonraker':
      return new MoonrakerPrinter(host, secret ?? undefined);
    case 'prusalink':
      return new PrusaLinkPrinter(host, secret ?? '');
    case 'bambu':
      return new BambuPrinter(host, secret ?? '', serial ?? '');
    case 'elegoo':
      return new ElegooPrinter(host);
  }
}
