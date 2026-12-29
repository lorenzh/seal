import { z } from 'zod';
import { PLATES } from './orca/plates.ts';

const degrees = z.number().min(-360).max(360).optional();

/** What agents and the web interface send to slice something. */
export const sliceInput = z.strictObject({
  modelId: z
    .string()
    .optional()
    .describe('Id returned by the upload, for one model as it is. Otherwise use objects'),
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
});
