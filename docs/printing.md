# Printing

`src/printer/creality.ts` talks to the stock firmware of the Ender-3 V3 KE. The interface has no
documentation and no login. What we know comes from
[Orca's source](https://github.com/SoftFever/OrcaSlicer/blob/main/src/slic3r/Utils/CrealityPrint.cpp),
[notes by destinal](https://github.com/destinal/scribbler/blob/main/docs/creality-lan-protocol.md) and
a recording of our own printer.

| Step | Request | Seen on the real printer |
| --- | --- | --- |
| Check the model | `GET /info` returns `"model":"F005"` | Yes |
| Read the state | Connect to `ws://<host>:9999/`. It sends everything once, then only changes | Yes, firmware 1.1.0.17 |
| Camera | `GET http://<host>:8080/?action=snapshot` returns a JPEG of 1920 x 1080 | Yes |
| Upload | `POST /upload/<name>` with the form field `file` and no other | Yes |
| Check the upload | `{"method":"get","params":{"reqGcodeFile":1}}` lists names and sizes | Yes |
| Start | `{"method":"set","params":{"opGcodeFile":"printprt:/usr/data/printer_data/gcodes/<name>"}}` | Yes |
| Pause | `{"method":"set","params":{"pause":1}}`, and `0` to go on | Yes, with a pause of 17 seconds |
| Stop | `{"method":"set","params":{"stop":1}}` | Only in the code of its web page |
| Move | `{"method":"set","params":{"gcodeCmd":"G90\nG1 Z50.00 F600\nG1 X110.00 Y110.00 F3000"}}` | **Not yet** |

- `get` reads and `set` changes something. Reading the state sends neither.
- Orca also sends an empty field `path` with the upload. The KE then writes the form headers of `file`
  into the G-code, 182 bytes on our first try. The size check caught it. The printer's own web page sends
  only `file`.
- The printer does not confirm a start and may close the connection. The start counts only when the
  state shows that this file is printing. If it does not within 30 seconds, nothing is subtracted and
  the user has to look at the printer.
- `state` is 0 idle, 1 printing, 2 finished, 3 failed, 4 stopped, 5 paused. It can be 0
  during a job, so `deviceState` must be 0 too. slicer calls 0 with a job `busy`.
- Pause, resume and stop name the file that the owner saw. They are sent only while that file prints, and
  count only when the state shows it. A print that runs out of filament or lost power has other
  questions on the display. slicer does not answer those.
- Before a print the printer heats and prepares for about 9 minutes with its own temperatures. The state
  is already 1 then, with 0 layers.
- `video` is 1 in the status of our printer with a camera. We assume it is 0 without one. The camera also
  has a stream (`/?action=stream`), but it takes about 15 Mbit/s for each viewer. We ask for single
  pictures instead and share them between all who watch.
- Some numbers arrive as strings.

## Pause and resume

Seen on the real printer on 2026-12-29, with TPU at 210 °C in layer 3:

- It reported the pause within seconds, moved the head up and away from the parts, and set the nozzle to
  140 °C. The bed stayed at 50 °C.
- After resume `state` was 0 while the nozzle heated up again, for less than 20 seconds from 189 °C. Then it
  printed on. A longer pause cools down to 140 °C and takes longer. That one is not tried yet.
- So a resume counts as done when the printer is `busy`, and nobody waits for the heat.
- **Never send a stop while it heats up to go on.**
  [The notes by destinal](https://github.com/destinal/scribbler/blob/main/docs/creality-lan-protocol.md) say
  that a KE hangs after that until it is switched off. slicer refuses it, and shows no buttons meanwhile.

## Moving the head

`move` takes a place in millimeters and sends absolute G-code in one command. The printer's own web page uses
`setPosition`, which moves by a distance, so an old position would lead to the wrong place.

- Only while the printer is ready. During a print or a pause it is refused.
- X and Y from 0 to 220, Z from 5 to 240, see `MOVE_RANGE`. The lowest height keeps the nozzle off the plate.
- Up before it goes sideways, and down only after that.
- When `autohome` does not show all three axes it homes first with `G28`. That goes down to the middle of the
  plate, so the page asks whether the plate is empty.
- It counts when the printer is `busy` or its position changes. Where the head ends up shows in `list_printers`.

**Try it on the real printer with the owner next to it before anyone relies on it.** Start with an empty plate and
a small move at Z 50, and check that `deviceState` and `curPosition` change as expected.

## Pauses in the G-code

A job can have pauses (see [slicing](slicing.md)). The G-code then has the command from the printer profile,
which is `PAUSE` for the KE. **Not tried on the real printer yet.** Test it with a small part first, also how long
the nozzle and the bed stay warm while it waits.

## News about a print

`src/core/print-watch.ts` looks at every printer twice a minute and sends a notification when a print is
finished, failed, paused by itself or suddenly gone. It also notices prints that were started at the printer.
It stays quiet about what the owner did in slicer and about a print that was stopped at the display.

The table `watched_prints` holds what was running at the last look, so a restart of the server loses nothing.
A printer that does not answer says nothing about its print: the news comes when it is back.

`test/fake-printer.ts` answers with the recorded state. Its upload, list and start behave as
the real printer did, and so do pause and resume. Stop follows the code of the printer's web page, and moving
is what we expect.
