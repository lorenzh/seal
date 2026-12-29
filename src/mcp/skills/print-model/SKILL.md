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

For a model the user already has, look with `list_files` before you upload it again. When its project has
documents, read them with `get_file`: they may say how to print or assemble the parts. When you bring new parts
that belong together, create a project with `save_folder` and upload into it. Ask before you sort files
that the user did not talk about.

1. **Choose.** `list_printers` for the machine profile, the plate and the state, `list_spools` for the
   filament. Ask which spool is loaded when it is not clear. `list_profiles` with kind `process` and the
   printer shows the qualities. Take the 0.20 mm standard one unless the user wants it finer or faster.
2. **Check the model.** It has to be an STL in millimeters, lying the way it should be printed: flat side
   down, few overhangs. When it does not lie like that, turn it: pass it to `slice` in `objects` with a
   `rotation`. A model in inches needs the `scale` 25.4. `objects` also takes `copies` and several models for
   one plate, all with the same profiles.
3. **Slice.** `get_upload_command`, run it, or take the id from `list_files`. Then `slice`, then `get_job`. Tell the user the print time, the
   filament use and whether the spool holds enough.
4. **Settings.** Supports, brim, infill and walls come from the process profile. When this print needs
   something else, pass it to `slice`: `settings` with Orca's own names, like `sparse_infill_pattern`
   gyroid, `sparse_infill_density` 20% or `enable_support` 1 with `support_type` tree(auto), and `speed` in
   percent. `get_profile` shows the names and what the profile does. Save a process profile only for what the
   user wants again and again, as a new one that inherits the used one.
   `pauses` takes heights in millimeters. The print pauses after the last layer that is not above the height,
   and `get_job` tells the exact one. For a nut or a magnet that is the top of its pocket. Tell the user where
   it pauses, and that they resume it on the Printers page or at the printer. You can also ask with
   `control_printer`.
5. **Print.** Ask whether the plate is empty and the spool is loaded. Then call `start_print` and give the
   user the link. Only they can start it, and the request expires after 30 minutes. `get_print_request`
   tells how it went. After a refusal do not ask again on your own.
6. **Follow.** The printer heats and prepares for some minutes before the first layer. `list_printers` shows
   the progress. With a camera, `get_camera_photo` shows whether the first layer sticks. When it looks
   wrong, tell the user at once: they stop it fastest on the Printers page of slicer. You can also ask with
   `control_printer` to pause or stop it, and they confirm that with the link. When they want you to watch
   the whole print, follow the guide `watch-print`.
