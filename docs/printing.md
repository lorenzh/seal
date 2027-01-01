# Printing

`src/printer/printer.ts` holds what is the same for all printers: when a print may start, what counts as
started, and that a command only reaches the print that the owner saw. Every connection is a subclass that knows
one protocol, and `src/printer/connections.ts` lists them.

| Connection | Printers | Tested with | Move | Camera |
| --- | --- | --- | --- | --- |
| Creality | Ender-3 V3 KE with its own firmware | **Ender-3 V3 KE** | Yes | Yes |
| Moonraker | Klipper with Mainsail or Fluidd | Nothing real yet | Yes | Yes, when it has a snapshot on the printer |
| PrusaLink | MK4, MINI, XL, CORE One, MK3 with PrusaLink | Nothing real yet | No | No |
| Bambu Lab | A1, A1 mini, A2L, P1P, P1S, P2S, X1, H2S | Nothing real yet | No | A1, A2L and P1 only |
| Elegoo | Centauri Carbon, also with OpenCentauri | Nothing real yet | No | Yes |

**Tested** means that someone uploaded, started, paused and resumed a print on the real printer. All others are
written after documentation and the source of other programs, and run only against the simulated printers in
`test/`. The form in the web interface says so. To add a printer to the list, try it, then add it to `testedWith`.

A printer without a camera that Seal can read can use others in the network, see [cameras](camera.md).

### Try a connection on a real printer

Stand next to it, with an empty plate and a small part. Keep a finger near its own stop button.

1. "Test connection" finds the printer, and the card shows the right state and temperatures.
2. Start a print. The card shows it within 30 seconds, and progress and time look right.
3. Pause it, resume it, then stop it. After each one the card shows the new state.
4. Start a print while another one runs. Seal has to refuse it.
5. Where Seal can move the head: an agent asks for a small move at Z 50, and you confirm it.
6. Where Seal can heat: an agent asks for the nozzle at 50 °C and then for 0. The display shows both.

Then open an issue with the model, its firmware version and what happened.

### Secrets

The API key, password or access code is in `seal.db`, unencrypted, because the server needs it for every
request. Only the owner can set it. No answer of the API or the MCP tools contains it, not even for the owner. It
is dropped when the owner changes the connection.

## Creality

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
  during a job, so `deviceState` must be 0 too. Seal calls 0 with a job `busy`.
- Pause, resume and stop name the file that the owner saw. They are sent only while that file prints, and
  count only when the state shows it. A print that runs out of filament or lost power has other
  questions on the display. Seal does not answer those.
- Before a print the printer heats and prepares for about 9 minutes with its own temperatures. The state
  is already 1 then, with 0 layers.
- `printProgress` does not follow the time. On 2026-12-30 it stayed at 84 in the last layer with 6 minutes left, and
  then went to 100. Once a layer prints, Seal takes the progress from `printJobTime` and `printLeftTime`.
- `video` is 1 in the status of our printer with a camera. We assume it is 0 without one. The camera also
  has a stream (`/?action=stream`), but it takes about 15 Mbit/s for each viewer. We ask for single
  pictures instead and share them between all who watch.
- Some numbers arrive as strings.

### Pause and resume

Seen on the real printer on 2026-12-29, with TPU at 210 °C in layer 3:

- It reported the pause within seconds, moved the head up and away from the parts, and set the nozzle to
  140 °C. The bed stayed at 50 °C.
- After resume `state` was 0 while the nozzle heated up again, for less than 20 seconds from 189 °C. Then it
  printed on. A longer pause cools down to 140 °C and takes longer. That one is not tried yet.
- So a resume counts as done when the printer is `busy`, and nobody waits for the heat.
- **Never send a stop while it heats up to go on.**
  [The notes by destinal](https://github.com/destinal/scribbler/blob/main/docs/creality-lan-protocol.md) say
  that a KE hangs after that until it is switched off. Seal refuses it, and shows no buttons meanwhile.
  A stop that comes while a resume is on its way waits for it, and is checked after that.

### Moving the head

`move` takes a place in millimeters and sends absolute G-code in one command. The printer's own web page uses
`setPosition`, which moves by a distance, so an old position would lead to the wrong place.

- Only while the printer is ready. During a print or a pause it is refused.
- Within the build space of the machine profile, with 5 mm less at the bottom and at the top. For the KE that is
  X and Y from 0 to 220 and Z from 5 to 240. `list_printers` shows it as `moveRange`.
- X, Y and Z alone or together. An axis that is left out is not in the G-code, so it stays. Without Z the printer has
  to be homed and the nozzle at least 5 mm high, so that it cannot scratch the plate.
- Up before it goes sideways, and down only after that.
- When `autohome` does not show all three axes it homes first with `G28`. That goes down to the middle of the
  plate, so the page asks whether the plate is empty.
- It counts when the printer is `busy` or its position changes. Where the head ends up shows in `list_printers`.

**Tried on the real KE on 2026-12-31**, with only Z 50 on a printer that was not homed. It homed, and stopped at Z 50 above
the middle of the plate after about 40 seconds.

- `state` stayed 4 (stopped) all the time. `deviceState` was above 0 while it homed, so it was not ready.
- It was ready again at Z 25, while the head still went up. So ready does not mean that the head stands still.
- `curPosition` shows places outside of the printer while it homes, like X 337 or Z 367.

Not tried there yet: X or Y alone, and a move when it is homed already.

### Heating

`heat` sends `M104` for the nozzle and `M140` for the bed the same way as a move. It counts when the printer reports the
new target, and nobody waits until it is hot. `src/core/heating.ts` decides:

- Only while the printer is ready, up to 260 °C for the nozzle and 100 °C for the bed. The owner has to say yes.
- When each heater has to be off is stored before the command goes out. Seal looks every 15 seconds and turns it off
  after 15 minutes, also after a restart, and also when someone chose another temperature at the display since.
- A start ends that at once, because the print needs its heat. A look that sees a print or a pause does too.
- Starts, moves and heating of one printer take turns, and no printer waits for another one. While Seal uploads a file
  to a hot printer, the heater stays on until the upload is over, which can take up to 10 minutes. The button waits
  too, so the display is faster then.
- While the printer is `busy`, only a target that is still the one of Seal gets turned off. A print that goes on after a
  pause is busy too. When someone started one at the display while Seal was off, with exactly the same temperature, Seal
  cannot tell them apart until it prints.
- The 15 minutes count on a clock that nobody can set, as long as Seal runs. After a restart only the stored time is
  left. When that is further away than 15 minutes, the clock went back, and the heater turns off at the first look.
- When it does not turn off, Seal tries again at every look and sends one notification.
- A printer that Seal heats cannot get another address or be removed until the heat is off or overdue, and never while
  something is on its way to it.
- Nothing turns it off while Seal does not run.

**Tried on the real KE on 2026-12-31**, with 50 °C for the nozzle and then 0. It takes `M104` while it does nothing, and
`deviceState` stays 0 while it heats and while it is hot, so it stays ready. It went from 17 to 50 °C in less than 20
seconds, and up to 53 °C.

Not tried there yet: the bed, higher temperatures, the end after 15 minutes, and whether the firmware turns the heat off
by itself. Only the Creality connection can heat, see `canHeat` in `src/printer/connections.ts`.

## Moonraker

`src/printer/moonraker.ts` follows the [documentation](https://moonraker.readthedocs.io).

- Moonraker answers a command when its macro is done, which can take minutes. Seal waits only a moment for a
  refusal, and then looks at the state.
- Layers show only when the G-code tells them to Klipper with `SET_PRINT_STATS_INFO`.
- Pictures come only from a snapshot address on the printer itself. Its settings must not make this server read
  other pages. The API key is not sent to the camera.
- The connection has no encryption, like all of them except Bambu Lab. Keep the printers in your home network.

## PrusaLink

`src/printer/prusalink.ts` follows the
[description](https://github.com/prusa3d/Prusa-Link-Web/blob/master/spec/openapi.yaml) and the firmware. It signs in
as `maker` with a digest, so the password itself never travels. The file goes to the first storage that can be
written, which is the USB drive on most printers. `ATTENTION` shows as a pause that needs someone at the display.

## Bambu Lab

`src/printer/bambu.ts` follows [OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI) and
[ha-bambulab](https://github.com/greghesp/ha-bambulab). It never uses their cloud.

- The printer needs LAN Only Mode **and** Developer Mode. Without the second one it shows its state, but refuses
  commands.
- The certificate has to come from Bambu Lab (`bambu-ca.pem`) and carry the serial number. The access code goes
  nowhere else.
- One MQTT connection stays open, because a P1 or A1 gets slow when it often has to send its full state.
- It prints a package (`.gcode.3mf`) and not bare G-code. Orca writes it, and Seal replaces the G-code in it when
  the job has pauses.
- **AMS:** it prints from the slot that is loaded, or from the only one with filament. With several filled slots and none
  loaded it refuses, because Seal does not know which spool is where. AMS HT is not supported.
- Printers with two nozzles, like the H2D, are refused.

## Elegoo Centauri Carbon

`src/printer/elegoo.ts` follows the
[notes of OpenCentauri](https://github.com/OpenCentauri/OpenCentauri/blob/main/docs/software/api.md) and Orca's
`ElegooLink.cpp`. The printer has no login. The Centauri Carbon 2 speaks something else and is refused, and so are
the resin printers.

## Pauses in the G-code

A job can have pauses (see [slicing](slicing.md)). The G-code then has the command from the printer profile,
which is `PAUSE` for the KE. **Not tried on the real printer yet.** Test it with a small part first, also how long
the nozzle and the bed stay warm while it waits.

## When the server stops

`src/main.ts` finishes a start that is on its way first, so that the spool, the activity and the emergency pause
fit the print. It takes no new ones meanwhile. Docker gives it three minutes, see `stop_grace_period`. A print that
runs already goes on without the server.

## News about a print

`src/core/print-watch.ts` looks at every printer twice a minute and sends a notification when a print is
finished, failed, paused by itself or suddenly gone. It also notices prints that were started at the printer.
It stays quiet about what the owner did in Seal and about a print that was stopped at the display.

The table `watched_prints` holds what was running at the last look, so a restart of the server loses nothing.
A printer that does not answer says nothing about its print: the news comes when it is back.

`test/connections.test.ts` runs the same rules against a simulated printer of every new kind.
`test/fake-printer.ts` answers with the recorded state. Its upload, list and start behave as
the real printer did, and so do pause and resume. Stop follows the code of the printer's web page, and moving
is what we expect.
