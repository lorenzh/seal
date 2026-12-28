---
name: add-spool
description:
  Adds a filament spool from its label or a photo of it, with a fitting filament profile. Use when the user
  has a new spool, sends a photo of a label, or a spool is empty or was weighed.
---

# Add a spool

1. **Read the label.** Vendor, product, material, color, net weight, and the temperatures for nozzle and
   bed. Say what you cannot read and ask for it. Do not guess the color from a photo with colored light.
2. **Look for a double.** `list_spools`: the same product may be there already, as an old or empty spool. A
   new spool is a new entry, unless the user wants to correct an old one.
3. **Find the profile.** `list_profiles` with kind `filament` and the printer.
   - The user has a profile for this vendor and product: use it. Colors of one product share it, with its
     calibrated values.
   - There is none: create one with `save_profile` that inherits the closest one for this printer, first by
     vendor, else the generic one of the material. Set what the label says: `nozzle_temperature_range_low`
     and `nozzle_temperature_range_high`, `nozzle_temperature` and `nozzle_temperature_initial_layer`. Write
     the source into the reason.
4. **Save.** `save_spool` with vendor, material and color as the name, the hex color, and the filament left.
   A new spool has the net weight of the label. A used one: its weight minus the empty spool.
5. **Offer the calibration** when the profile is new. The guide is `calibrate-filament`.

An empty spool stays in the list with 0 grams.
