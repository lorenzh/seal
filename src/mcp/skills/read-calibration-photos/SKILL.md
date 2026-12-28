---
name: read-calibration-photos
description:
  How to read the value from photos of a temperature tower, a pressure advance tower or flow pads. Use
  before suggesting a calibration value, or when the user sends a photo of such a print.
---

# Read calibration photos

`get_calibration` shows the photos, the `scale` of the print and the value that was in the profile `before`.
Only values on that scale can be saved.

## First: is the photo good enough

- You can tell which test it is and which end is the bottom, or which pad is which.
- The part that matters is sharp. Layer lines are visible, and white filament is not blown out.
- When you have the file, crop and enlarge the part you judge. The whole picture hides fine strings and
  ridges.

If not, ask for one better photo and say exactly what: closer, light from the side, darker, or with the top
and bottom edge in the picture. Never fill a gap with the value you expect.

Compare all samples with each other before you decide. Note what you see on each, then choose. Do not start
from the value in the profile and look for a confirmation.

## Sizes are known

Never ask for a ruler. The print is its own scale, because the size of every model is known: compare pixels
with an edge of the print that you know, close to the place you measure and at the same distance from the
camera.

| Print                  | Size                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| Temperature tower      | 44.5 mm wide, every block 10 mm high                                  |
| Pressure advance tower | 51 mm high, 70 mm from corner to opposite corner                      |
| Flow pads              | 30 x 30 mm each, the centers 35 mm apart                              |
| Layers                 | 0.2 mm, on the pressure advance tower the layer height of its process |

For a model of the user, the STL file has the sizes.

## Temperature tower

The hottest block is at the bottom. Each block shows its temperature.

1. Strings between the parts of a block: rule out blocks with clear strings.
2. Bridges and overhangs: rule out sagging and curled edges. They are typical for too hot.
3. Dull, rough or splitting layers are typical for too cold. Splitting rules a block out completely.
4. From the blocks that are left take the middle one. When only the looks differ, prefer the warmer one,
   because layers bond better.

Ask the user to try to break the tower at the chosen block when strength matters. Strings on every block
point to wet filament.

## Pressure advance tower

The value grows from the bottom to the top. `scale` says by how much for every millimeter.

1. Look at the corners, not at the flat sides. The seam is at the back: leave that corner out.
2. Too low, near the bottom: corners bulge outwards and lines get wider there.
3. Too high, further up: gaps before and after the corner, thin or rounded edges.
4. Find the lowest and the highest place where the corner is sharp and even, and take the middle.
5. Measure the height with the tower itself, which is 51 mm high. Take the pixel rows of the bottom edge,
   the top edge and the place you found, all at the same corner: height = 51 x (bottom - place) / (bottom -
   top). Crop the corner to find the rows, do not estimate them from the whole picture. When an edge is
   missing, count the layers from the other one: each has the layer height of the process, usually 0.2 mm.
6. Value = start + height in millimeters x the step per millimeter. With 0.002 for each millimeter, 10 mm
   mean 0.02.

## Flow pads

Eleven pads show the difference to the old flow ratio, from -0.05 at the back left to +0.05 at the front
right.

1. Too much flow: a ridge where the inner spiral meets the outer arcs, rough or raised lines. Side light
   shows it as a shadow.
2. Too little flow: gaps between the lines, the layer below shines through.
3. Take the pad without a ridge and without gaps. When two are equal, take the lower one.
4. Ask the user to run a fingernail across the best three pads. Touch finds ridges that a photo hides. When
   the photo and the finger disagree, tell the user, and ask which one matters to them.

Suggest the `value` of that pad from `scale`, not the number printed on it: with 1.00 before, the pad +0.01
means 1.01.

## The reason

`suggest_calibration` wants what you saw, because it ends up in the history of the profile. Name the chosen
sample and why its neighbors lost:

> Best: <sample>, because <what is clean there>. <Neighbor below> has <fault>, <neighbor above> has <fault>.
