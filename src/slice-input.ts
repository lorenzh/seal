import { z } from 'zod';
import { FASTEST, MOST_PAUSES, SLOWEST } from './core/job-settings.ts';
import { PLATES } from './orca/plates.ts';

const degrees = z.number().min(-360).max(360).optional();

/** What agents and the web interface send to slice something. */
export const sliceInput = z.strictObject({
  modelId: z
    .string()
    .optional()
    .describe(
      'Id from the upload or from list_files, for one model as it is. Otherwise use objects',
    ),
  objects: z
    .array(
      z.strictObject({
        modelId: z.string(),
        copies: z.number().int().min(1).max(100).optional(),
        rotation: z
          .strictObject({ x: degrees, y: degrees, z: degrees })
          .optional()
          .describe(
            'Degrees around fixed axes, first x, then y, then z. After that the model is put on the plate again',
          ),
        scale: z
          .number()
          .min(0.01)
          .max(1000)
          .optional()
          .describe('1 is the size of the file. 25.4 turns inches into millimeters'),
      }),
    )
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Models to turn, scale, copy or print together, all with the same profiles. Their place on the plate is found by itself',
    ),
  printer: z.string().describe('Name of a machine profile'),
  process: z.string().describe('Name of a process profile'),
  filament: z.string().describe('Name of a filament profile'),
  plate: z
    .enum(PLATES)
    .optional()
    .describe(
      'Build plate, which decides the bed temperature. Leave it out to use the one on the printer. A smooth PEI plate is the High Temp Plate',
    ),
  settings: z
    .record(z.string(), z.union([z.string(), z.array(z.string())]))
    .optional()
    .describe(
      'Process settings of Orca for this job only, as strings, with the names from get_profile. For example sparse_infill_pattern gyroid, sparse_infill_density 20%, wall_loops 3, enable_support 1 with support_type tree(auto) or normal(auto). The profile stays as it is',
    ),
  speed: z
    .number()
    .min(SLOWEST)
    .max(FASTEST)
    .optional()
    .describe(
      'Percent of the speeds in the process profile, for this job only. Not for the first layer, bridges, overhangs and travel',
    ),
  pauses: z
    .array(z.number().positive())
    .max(MOST_PAUSES)
    .optional()
    .describe(
      'Heights in millimeters where the print waits until the user resumes it, for example to put in a nut or change the color. It pauses after the last layer that is not above the height. get_job tells the exact heights',
    ),
});
