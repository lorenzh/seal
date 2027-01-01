# Web interface

An Angular app in `web/`. The server delivers the built files, and the app talks to the JSON API under
`/api` in `src/api.ts`. Uploads and downloads use the same routes as agents.

## Work on it

```bash
bun run build:web   # writes web/dist
bun run dev         # http://localhost:8790
```

`dev` runs the real server with real slicing and simulated printers of every kind (`test/fake-*.ts`). It
never connects to a real printer, and its data is gone when it stops. The password is `seal-development`.
`/dev/printing` and `/dev/idle` switch what the simulated Creality does. After a change, run `build:web` again and reload.

## Design

It follows the design language of losoft.dev, adapted from a website to an application: calm surfaces, thin lines, and
the colours of the seal instead of the blue of that site. Sand is for surfaces, dark slate for text and buttons, coral for
links and what is chosen, and red only for errors and deleting. The project page in `site/` has the same colours. There is a seal with a spool on its nose that shows how far the print is. The colours are in
`web/src/styles.css`, under the names Spartan uses.

- The phone comes first. Lists and details are separate pages there and stand side by side from 1024 px.
- On a phone the navigation has three places: Parts (Jobs and Files), Printers, and Material (Spools and Profiles).
  The two lists of a place switch in their title bar. The settings are next to the printer status on top. From 1024 px
  every page has its own entry on the left. `layout/sections.ts` decides what belongs together.
- Light and dark follow the device. "Appearance" in the settings chooses one of them for this device.
- The seal is in `web/src/app/mascot`. The filament on its spool has the colour of the spool in use and gets less with
  the progress. While it prints the spool turns in small steps, so that a page that stays open
  needs little battery, and the seal moves for four seconds with every percent. It stands still for people who want less motion.
- Targets are at least 44 px on phones, contrast is at least 4.5:1, and nothing is cut off at 320 px
  with 200 % text.
- It loads nothing from other sites.

## Things to know

- `Seal` in `web/src/app/api/seal.ts` holds jobs, files, spools and printers and asks for them again every
  few seconds, because agents change them too. Choices on a page must survive that.
- Printers are added, changed and removed in the settings (`/settings/printers`). The Printers page shows what they do,
  with the build plate, because that changes often.
- The form for a printer builds itself from `/api/printer-connections`: which fields it needs, and with which real
  printers a connection was tested. A saved secret never comes back, the field only says that there is one.
- The plate in the 3D view has the size of the chosen printer.
- The server answers printer states from a cache of 5 seconds, so that open pages do not flood the
  printer. A print always checks the printer itself.
- `Login` in `web/src/app/api/login.ts` knows who is signed in. Any answer with status 401 shows the login
  page. See [login](login.md).
- `web/public/sw.js` shows notifications and opens the request on a tap. It keeps no files on purpose: Seal
  needs its server, and an old page would only cause trouble. Browsers run it only on HTTPS or `localhost`.
- What someone ticks or proves counts only for the request that was open then. Another one opens in the same page.
- The page of a print request asks for a passkey, code or password. The server decides which one, see
  [login](login.md).
- A print that waits for an answer shows in the app itself, whether or not notifications work: on top of
  every page, as a badge on Jobs and Parts, and at its job and its printer. All of them read `waitingPrints` in `Seal`.
- What Seal heats shows at its printer with the time left and a button to turn it off (`/api/heaters`).
- A request to control a printer works the same way, with its own page `/controls/:id`, a badge on Printers and
  `waitingControls`. `prints/proof-form.ts` asks for the passkey, code or password on both pages.
- `/connect` is the page that asks whether an agent may connect. `App` shows it without the navigation. Its
  address carries the signed request, so it has to survive signing in.
- "On the plate" on the job page turns, scales and copies models and adds more of them. The viewer only puts
  them next to each other. Orca finds the real places, which the layers show after slicing.
- "Only for this print" changes infill, support, speed and pauses of one job. An empty field means like the profile.
  What an agent set beyond that is listed there and can be taken out.
- Pauses show as a sheet through the model, and as marks at the layer slider that jump to the layer. The marks
  come from the G-code, so they are what the printer does, until someone changes the pauses. Then they show the
  plan for the next slicing.
- Pause, resume and stop send the name of the file on the page, so that a page that is out of date cannot stop
  another print. "Select" in the job list deletes several jobs, one request each. Deleting something asks once more right at the button (`ui/remove-button.ts`). So do
  pausing and stopping a print.
- **Choices are saved at once**, with `Seal.save`: a checkbox when it is ticked, a field when someone leaves it or the page. A
  message says "Saved", and when it fails, the page shows again what is saved. A button "Save" is only left where
  several details belong together, like a printer or a camera and its address, a profile with its reason, or a folder.
- The dialog that starts a print takes two steps: the first checks and returns a code, the second needs it. Do
  not add a shorter way.
- Every printer gets its own card. A printer that does not answer is asked again
  in the background, so it does not slow down the others.
- `/settings` is a list of pages, one for each topic. `settings/settings-pane.ts` is the frame of each one. A new setting
  goes to the page of its topic, or gets a page of its own. `/account` still leads there.
- Developer mode is a setting of the server. `ui/raw-data.ts` shows what the server sent, on jobs, printers and checks,
  and nothing when the mode is off.
- `/printer/checks` lists the prints that the monitoring looked at, and `/printer/checks/print?file=` the checks of one,
  see [monitoring](monitoring.md). The job page links there.
- On the printer page the camera is hidden until someone taps the camera button, or someone used the emergency pause. The page of a print request
  shows it at once, next to the model, because that is where someone has to check the plate. A visible
  camera asks for one picture after the other, at most 5 a second, and only while it is visible. When none
  arrives it goes dark, so that an old picture never looks live. With several cameras there is a switch, and only one picture
  loads (`printer/camera-view.ts`).
- Spools can be filtered by one or more colours and sorted. Empty spools (less than 1 g) always come last. The names
  of the colours come from the hex value, see `web/src/app/spools/sorting.ts`. On a phone the colours are one line
  that scrolls sideways.
- The Files page shows one project or folder at a time, `/files?folder=<id>`. A file has its own address, `/files/<id>`,
  and the list next to it shows the folder that the file is in.
- Documents come from other people. The server sends files only as downloads (`/api/files/<id>/content`), and the app
  draws them itself. Markdown goes through `files/markdown.ts`, which shows raw HTML as text and loads no pictures,
  and then through the sanitizer of Angular. Never use `bypassSecurityTrust` for them.
- PDF.js draws PDFs on canvases, because phones do not show a PDF inside a page. It draws only the pages near the
  screen. Its worker and fonts are copied to `pdfjs/` by `angular.json`. Text in a PDF cannot be selected.
- The pictures in the job list come from `/models/<id>/preview.png`. The server draws them in grey from
  the STL and keeps them in memory (`src/core/preview.ts`), the page adds the colour of the filament. It draws in a
  worker and gives up after 10 seconds, or at once over 100 MB, because a file can be made to take minutes. The page
  shows a box then.
- "Edges" in the viewer draws a line along every edge, for models and layers alike. `web/src/app/viewer/outlines.ts`
  finds them in the picture, where the direction or the depth of the surface jumps. The choice stays on the device.
- The layer preview reads the G-code in a worker (`web/src/app/viewer/gcode.ts`) and draws all lines in
  one call.
- The profile editor offers settings with a single value. Lists and G-code are shown, but only agents
  can change them.
