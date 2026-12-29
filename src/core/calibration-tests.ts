import { join } from 'node:path';
import type { SettingValue } from '../orca/cli.ts';
import { RequestError } from './request-error.ts';
import type { SliceSetup } from './slice.ts';
import { Mesh } from './stl.ts';

/** In the order Orca recommends. Each test builds on the results of the ones before it. */
export const CALIBRATION_TESTS = ['temperature', 'pressure_advance', 'flow'] as const;

export type CalibrationTest = (typeof CALIBRATION_TESTS)[number];

/** How a printed test turns into a value. */
export type Scale =
  /** The print shows these values next to each other. */
  | { kind: 'samples'; samples: { label: string; value: number }[] }
  /** The value grows with the height of the print. */
  | { kind: 'height'; start: number; perMillimeter: number; millimeters: number };

/** For the user and for an agent that looks at the photo. */
export const HOW_TO_READ: Record<CalibrationTest, string> = {
  temperature:
    'Each block is printed 5 °C cooler than the one below it, and shows its temperature. Look for the block with clean overhangs and bridges, no strings and a smooth surface. If several look equally good, take the middle one. Layers that split are too cold.',
  pressure_advance:
    'The value grows by 0.002 with every millimeter from the plate. Look at the corners: they bulge at the bottom, where the value is too low, and get gaps or rounded edges at the top, where it is too high. Find the height where they are sharp and even. The tower is 51 mm high, so no ruler is needed: take the photo straight from the front, with one corner sharp from the bottom edge to the top edge.',
  flow: 'Each pad shows how much was added to the flow ratio, from -0.05 to +0.05. Look for the smoothest top without gaps between the lines, and without a ridge where the inner spiral meets the outer arcs. Light from the side makes both visible. If two look the same, take the lower one.',
};

export type TestPlan = { model: Mesh; scale: Scale; setup: SliceSetup; before: number };

type Settings = Record<string, SettingValue>;

/** The numbers fit Orca's own tests, see `Plater.cpp` in its source. */
const TOWER = { hottest: 500, step: 5, blockHeight: 10 };
const PRESSURE_ADVANCE = { end: 0.1, perMillimeter: 0.002 };
const PAD = { distance: 35, columns: 4 };
const LAYER_HEIGHT = 0.2;

/** Prepares one test print. The models and settings follow what desktop Orca does. */
export async function planTest(
  test: CalibrationTest,
  modelsDir: string,
  machine: Settings,
  filament: Settings,
): Promise<TestPlan> {
  if (number(machine, 'nozzle_diameter') !== 0.4) {
    throw new RequestError('The calibration prints are made for a 0.4 mm nozzle');
  }
  if (test === 'temperature') return temperaturePlan(modelsDir, filament);
  if (test === 'pressure_advance') return pressureAdvancePlan(modelsDir, machine, filament);
  return flowPlan(modelsDir, machine, filament);
}

/** The settings that hold the result of a test. */
export function resultSettings(test: CalibrationTest, value: number, filament: Settings): Settings {
  if (test === 'flow') return { filament_flow_ratio: [String(value)] };
  if (test === 'pressure_advance') {
    return { enable_pressure_advance: ['1'], pressure_advance: [String(value)] };
  }
  // A first layer that was hotter on purpose stays hotter.
  const extra =
    number(filament, 'nozzle_temperature_initial_layer') - number(filament, 'nozzle_temperature');
  return {
    nozzle_temperature: [String(value)],
    nozzle_temperature_initial_layer: [String(value + extra)],
  };
}

/** Whether a value can come from this test. */
export function onScale(scale: Scale, value: number): boolean {
  if (scale.kind === 'samples') return scale.samples.some((sample) => sample.value === value);
  const end = scale.start + scale.perMillimeter * scale.millimeters;
  return value >= scale.start && value <= round(end);
}

async function temperaturePlan(modelsDir: string, filament: Settings): Promise<TestPlan> {
  const { hottest, step, blockHeight } = TOWER;
  const high = Math.floor(number(filament, 'nozzle_temperature_range_high') / step) * step;
  const low = Math.ceil(number(filament, 'nozzle_temperature_range_low') / step) * step;
  const blocks = (high - low) / step + 1;
  if (blocks < 2 || low < 150 || high > 300) {
    throw new RequestError(
      `The profile allows ${low} to ${high} °C. Correct nozzle_temperature_range_low and _high first`,
    );
  }
  // The model has a block for every temperature, the hottest at the bottom.
  const bottom = ((hottest - high) / step) * blockHeight;
  const tower = await readModel(modelsDir, 'temperature.stl');
  const edge = 0.001;
  return {
    model: tower.between(bottom + edge, bottom + blocks * blockHeight - edge).placedAt(0, 0),
    before: number(filament, 'nozzle_temperature'),
    scale: {
      kind: 'samples',
      samples: Array.from({ length: blocks }, (_, i) => high - i * step).map((value) => ({
        label: `${value} °C`,
        value,
      })),
    },
    setup: {
      layerChangeGcode: `M104 S{${high} - ${step} * int((layer_z - 0.05) / ${blockHeight})}`,
      filament: {
        nozzle_temperature: [String(high)],
        nozzle_temperature_initial_layer: [String(high)],
      },
      process: {
        ...{ layer_height: String(LAYER_HEIGHT), initial_layer_print_height: String(LAYER_HEIGHT) },
        brim_type: 'no_brim',
        ...{ alternate_extra_wall: '0', seam_slope_type: 'none', overhang_reverse: '0' },
        precise_z_height: '0',
      },
    },
  };
}

async function pressureAdvancePlan(
  modelsDir: string,
  machine: Settings,
  filament: Settings,
): Promise<TestPlan> {
  if (machine.gcode_flavor !== 'klipper') {
    throw new RequestError('The pressure advance test only knows printers with Klipper');
  }
  const { end, perMillimeter } = PRESSURE_ADVANCE;
  const millimeters = Math.ceil(end / perMillimeter) + 1;
  const tower = await readModel(modelsDir, 'pressure_advance.stl');
  return {
    model: tower.between(0, millimeters).placedAt(0, 0),
    before: number(filament, 'pressure_advance'),
    scale: { kind: 'height', start: 0, perMillimeter, millimeters: millimeters - 1 },
    setup: {
      layerChangeGcode: `SET_PRESSURE_ADVANCE ADVANCE={${perMillimeter} * int(layer_z - 0.05)}`,
      filament: { slow_down_layer_time: ['1'], adaptive_pressure_advance: ['0'] },
      process: {
        ...{ wall_loops: '2', top_shell_layers: '0', bottom_shell_layers: '0' },
        ...{ sparse_infill_density: '0%', alternate_extra_wall: '0', seam_position: 'back' },
        ...{ brim_type: 'no_brim', seam_slope_type: 'none' },
        max_volumetric_extrusion_rate_slope: '0',
      },
    },
  };
}

async function flowPlan(
  modelsDir: string,
  machine: Settings,
  filament: Settings,
): Promise<TestPlan> {
  const before = number(filament, 'filament_flow_ratio');
  const area = [machine.printable_area ?? []].flat().map((corner) => corner.split('x').map(Number));
  // A round plate has its middle at 0.
  const [middleX = 0, middleY = 0] = [0, 1].map((axis) => {
    const values = area.map((corner) => corner[axis] ?? 0);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });
  const modifiers = Array.from({ length: 11 }, (_, i) => round((i - 5) / 100));
  const rows = Math.ceil(modifiers.length / PAD.columns);

  const pads = await Promise.all(
    modifiers.map(async (modifier, i) => {
      // From the least flow at the back left to the most at the front right.
      const x = middleX + ((i % PAD.columns) - (PAD.columns - 1) / 2) * PAD.distance;
      const y = middleY - (Math.floor(i / PAD.columns) - (rows - 1) / 2) * PAD.distance;
      const pad = await readModel(modelsDir, join('flow', `${modifier}.stl`));
      return {
        mesh: pad.placedAt(x, y),
        settings: { print_flow_ratio: String(round((before + modifier) / before)) },
      };
    }),
  );
  return {
    model: Mesh.join(pads.map(({ mesh }) => mesh)),
    before,
    scale: {
      kind: 'samples',
      samples: modifiers.map((modifier) => ({
        label: modifier > 0 ? `+${modifier}` : String(modifier),
        value: round(before + modifier),
      })),
    },
    setup: {
      parts: pads.map(({ mesh, settings }) => ({
        triangles: mesh.triangles.length,
        settings: { ...PAD_SETTINGS, ...settings },
      })),
      process: {
        ...{ layer_height: String(LAYER_HEIGHT), initial_layer_print_height: String(LAYER_HEIGHT) },
        ...{ alternate_extra_wall: '0', reduce_crossing_wall: '1' },
        max_volumetric_extrusion_rate_slope: '0',
      },
    },
  };
}

const PAD_SETTINGS = {
  ...{ wall_loops: '1', only_one_wall_top: '1', thick_internal_bridges: '0' },
  ...{ sparse_infill_density: '35%', sparse_infill_pattern: 'rectilinear' },
  ...{ bottom_shell_layers: '2', top_shell_layers: '5' },
  ...{ top_shell_thickness: '0', bottom_shell_thickness: '0' },
  ...{ detect_thin_wall: '1', filter_out_gap_fill: '0', gap_fill_target: 'nowhere' },
  ...{ top_surface_line_width: '0.48', internal_solid_infill_line_width: '0.48' },
  ...{ top_surface_pattern: 'archimedeanchords', top_solid_infill_flow_ratio: '1' },
  ...{ infill_direction: '45', solid_infill_direction: '135' },
  ...{ align_infill_direction_to_model: '1', ironing_type: 'no ironing', seam_slope_type: 'none' },
  // Prints the spiral in the middle last, so that too much material shows where the two meet.
  calib_flowrate_topinfill_special_order: '1',
};

async function readModel(dir: string, file: string): Promise<Mesh> {
  return Mesh.read(await Bun.file(join(dir, file)).bytes());
}

function number(settings: Settings, key: string): number {
  const value = Number([settings[key]].flat()[0]);
  if (settings[key] === undefined || Number.isNaN(value)) {
    throw new RequestError(`The profile has no usable value for ${key}`);
  }
  return value;
}

/** Keeps sums like 0.95 + 0.01 free of rounding noise. */
function round(value: number): number {
  return Number(value.toFixed(4));
}
