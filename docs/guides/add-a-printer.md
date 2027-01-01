# Add your printer

Give the printer a fixed address in your router first. Otherwise Seal loses it when the address changes.

1. Open Settings, then Printers, and choose "Add printer".
2. Give it a name and choose the connection. The table below shows which one fits.
3. Enter the address. The printer shows it in its network settings.
4. Enter the password, key or serial number, if the form asks for one.
5. Choose "Test connection". Seal looks if the right kind of printer answers.
6. Choose the machine profile for your printer and its nozzle.
7. Choose the build plate that's on the printer now, then "Add printer".

<p>
<img src="../../site/shots/guides/add-printer-desktop.webp" alt="The form for a new printer, with its connection, address, machine profile and build plate" width="640">
<img src="../../site/shots/guides/add-printer-phone.webp" alt="The same form on a phone" width="195">
</p>

| Connection | Printers | Tested with |
| --- | --- | --- |
| Creality | Ender-3 V3 KE with its stock firmware | Ender-3 V3 KE |
| Moonraker | Klipper printers: Voron, Sovol, Qidi, rooted Creality and others | Only simulated |
| PrusaLink | MK4, MINI, XL, CORE One, MK3 with PrusaLink | Only simulated |
| Bambu Lab | A1, A1 mini, A2L, P1P, P1S, P2S, X1, H2S | Only simulated |
| Elegoo | Centauri Carbon, not the Carbon 2 | Only simulated |

I only have an Ender-3 V3 KE. With any other printer, stay next to it for the first print and follow
[these steps](../printing.md#try-a-connection-on-a-real-printer).

## Bambu Lab

Turn on LAN Only Mode and Developer Mode at the printer. Without Developer Mode, Seal sees the printer but can't print.

With an AMS, load the filament before you print. If several slots are filled and none is loaded, Seal doesn't start the
print, because it can't know which spool is where.

## Add a camera

If your printer has no camera, or if you want to see it from another side, [use your own](cameras.md).

## Change or remove it

Open Settings, Printers and choose the printer. "Settings" next to a printer on the Printers page leads there too.
A printer that is switched off is in the list as well.

You can rename a printer during a print. An [emergency pause](../monitoring.md#emergency-pause) keeps its
original deadline. While it is active, Seal refuses a different address, connection type or serial number.
Removing the printer cancels the automatic stop. It does not stop the print.

## When you change the plate

Choose the new one under "Build plate on the printer" on the Printers page. A job that was sliced for another plate
doesn't print.

## What agents see

Agents see the name of the printer and what it does. They don't see its address or its password, and only you can add,
change or remove a printer.
