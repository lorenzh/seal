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
| Pause | `{"method":"set","params":{"pause":1}}`, and `0` to go on | Only in the code of its web page |
| Stop | `{"method":"set","params":{"stop":1}}` | Only in the code of its web page |

- `get` reads and `set` changes something. Reading the state sends neither.
- Orca also sends an empty field `path` with the upload. The KE then writes the form headers of `file`
  into the G-code, 182 bytes on our first try. The size check caught it. The printer's own web page sends
  only `file`.
- The printer does not confirm a start and may close the connection. The start counts only when the
  state shows that this file is printing. If it does not within 30 seconds, nothing is subtracted and
  the user has to look at the printer.
- `state` is 0 idle, 1 printing, 2 finished, 3 failed, 4 stopped, 5 paused. It can be idle for a moment
  during a job, so `deviceState` must be 0 too.
- Pause, resume and stop name the file that the owner saw. They are sent only while that file prints, and
  count only when the state shows it. A print that runs out of filament or lost power has other
  questions on the display. slicer does not answer those.
- Before a print the printer heats and prepares for about 9 minutes with its own temperatures. The state
  is already 1 then, with 0 layers.
- `video` is 1 in the status of our printer with a camera. We assume it is 0 without one. The camera also
  has a stream (`/?action=stream`), but it takes about 15 Mbit/s for each viewer. We ask for single
  pictures instead and share them between all who watch.
- Some numbers arrive as strings.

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
the real printer did. Pause, resume and stop follow the code of the printer's web page.
