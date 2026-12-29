---
name: print-model
description:
  Takes an STL file to a finished print on the user's 3D printer, with the right profiles, a check of the
  result and the confirmation by the user. Use when they want to print or slice a model or ask how long or
  how much filament it takes.
---

# Print a model

For "print that again", look for the job with `list_jobs` first. When its filament and plate still fit, go
to step 5: it does not need to be sliced again. Slice it again when a profile was changed since then.

1. **Choose.** `list_printers` for the machine profile, the plate and the state, `list_spools` for the
   filament. Ask which spool is loaded when it is not clear. `list_profiles` with kind `process` and the
   printer shows the qualities. Take the 0.20 mm standard one unless the user wants it finer or faster.
2. **Check the model.** It has to be an STL in millimeters, lying the way it should be printed: flat side
   down, few overhangs. When it does not lie like that, turn it: pass it to `slice` in `objects` with a
   `rotation`. A model in inches needs the `scale` 25.4. `objects` also takes `copies` and several models for
   one plate, all with the same profiles.
3. **Slice.** `get_upload_command`, run it, `slice`, then `get_job`. Tell the user the print time, the
   filament use and whether the spool holds enough.
4. **Settings.** Supports, brim, infill and walls come from the process profile. When the model needs
   something else, create a process profile that inherits the used one, with a name that says what differs.
   Do not change a profile that other prints use, unless the user wants that.
5. **Print.** Ask whether the plate is empty and the spool is loaded. Then call `start_print` and give the
   user the link. Only they can start it, and the request expires after 30 minutes. `get_print_request`
   tells how it went. After a refusal do not ask again on your own.
6. **Follow.** The printer heats and prepares for some minutes before the first layer. `list_printers` shows
   the progress. With a camera, `get_camera_photo` shows whether the first layer sticks. When it looks
   wrong, tell the user at once: you cannot stop the print, but they can on the Printers page of slicer.
