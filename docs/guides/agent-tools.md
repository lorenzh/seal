# Choose what agents may do

Open Settings, then MCP. There you turn each tool on or off, for all agents at once. After a change, reconnect the agent, because an
open chat may still show the old tools.

<p>
<img src="../../site/shots/guides/tools-desktop.webp" alt="The list of tools that agents have, each with a box to turn it off" width="640">
<img src="../../site/shots/guides/tools-phone.webp" alt="The list of tools on a phone" width="195">
</p>

## What's on at first

Agents can see your printers, slice, upload files, change profiles and spools, and help you calibrate. All tools are on, except the ones for
deleting.

They can ask for a print, to pause, resume or stop it, to move the head and to heat the printer. Nothing of that happens without you. The
only exceptions make the printer safer: your agent can turn a heater off, and it can use the [emergency pause](watch-a-print.md) if you allow it
for a print.

## Heat the printer to change the filament

Tell your agent what you need:

> Heat the nozzle to 220 °C, I want to change the filament.

You confirm it on your phone or computer, like a print. The Printers page shows until when Seal heats and has a button to turn it off. After
15 minutes, Seal turns it off by itself.

- It only works while nothing prints and nothing is paused.
- The nozzle can go up to 260 °C and the bed up to 100 °C.
- Seal has to run to turn the heat off. After a restart it does that late, but it does it. If it can't, you get a notification.
- It only works with the Creality connection. On a real Ender-3 V3 KE I only tried the nozzle at 50 °C so far, so stay next to yours.

## Let agents delete

Turn on what you need under "Deleting": jobs, files, projects, spools, your own profiles or photos of a calibration. Your agent can then do
things like this:

> Delete all jobs of the old bracket.

Deleted profiles stay in the Git history. Everything else is gone.

## What agents can never do

- Start a print, resume one, or move or heat the printer without you
- See the address or the password of a printer
- Change the settings or your login

A key also opens the web API of Seal. An agent with a key could do there what you turned off here, except deleting. If you don't trust an
agent, don't give it a key.

## See what they did

Settings, then Activity, lists what agents did, with their names: what they asked for, and what they changed or deleted.

Not in the list are slicing jobs, new calibrations, and the photos and suggested values for a calibration. A value
that gets into a profile is in the list, as a change of that profile.
