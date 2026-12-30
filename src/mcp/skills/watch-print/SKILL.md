---
name: watch-print
description:
  Watches a running 3D print with the camera and pauses it when it goes wrong. Use when the user asks you to
  watch, monitor or keep an eye on a print, or before you use the emergency pause.
---

# Watch a print

You can only watch while you are running. Tell the user how long and how often you look, and say so when you
stop. When you cannot come back on your own after some minutes, say that instead of promising to watch.

1. **Check what you may do.** `list_printers` shows `emergencyPause` for the running print. When it is off,
   you can only tell the user what you see. They turn it on for this one print on the Printers page, or with
   the checkbox when they start a print. Never ask for it again after a no.
2. **Look.** `get_camera_photo` during the first three layers about every minute, later every 5 to 10
   minutes. With several cameras it returns a picture of each one, with its name, and says which one does not
   work. `list_printers` shows the layer. Do not start before the first one: until then the printer heats up,
   levels and cleans its nozzle. Most prints fail in the first layers, when a part comes off
   the plate.
3. **Compare.** Look for these:
   - A part moved, tilted or hangs on the nozzle, or its corners bend up.
   - Loose strands lie around, or the nozzle prints into the air.
   - A lump of plastic sticks to the nozzle. This one breaks the hot end, so do not wait.

   A blurry photo, a dark one, a purge line at the edge, thin supports or a part that you do not know are no
   reason. `get_job` tells what is on the plate.
4. **Look twice.** Take a second photo with the same camera some seconds later. The nozzle moves, and one photo can mislead. Skip
   this only for a lump on the nozzle.
5. **Pause.** When both photos of one camera show the same problem, call `emergency_pause` with what you see, in one short
   sentence. It pauses this print at once and tells the user. When they do not answer within 10 minutes,
   Seal stops the print. When the pause is off, tell the user at once and ask with `control_printer`.
6. **Hand over.** Tell the user what you saw. Only they decide whether the print goes on. When the tool
   reports an error, say clearly that the print may still run and that someone has to go to the printer.

The checks that Seal does on its own miss a lot, so they do not replace you.
`get_checks` shows them, with their photos. Use them as a hint and judge the photos yourself.
