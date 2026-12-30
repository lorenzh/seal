# Watching prints

A part that comes off the plate sticks to the nozzle, and the filament piles up around the hot end. Two parts of slicer
help against that. They are separate on purpose, and both are off until the owner turns them on.

| | Emergency pause | Print monitoring |
| --- | --- | --- |
| Who looks | An agent like Claude, over MCP | slicer, with a model by TypeSafe |
| What it may do | Pause one print | Send a notification |
| Turned on | For each print again | In the settings, for all prints |
| Code | `src/core/guard.ts` | `src/core/inspections.ts`, `src/vision/` |

**Not tried on the real printer yet:** the emergency pause, and the stop after it. The monitoring runs with a
real key since 2026-12-29. It missed the one real problem of its first nine checks, see below.

## Emergency pause

1. The owner ticks it when they start or confirm a print, or on the Printers page. It is good for exactly that file on
   that printer, and gone when another print starts or this one ends.
2. The agent looks at the camera, see the guide `watch-print`. When it sees a problem it calls `emergency_pause` with a
   reason. When it is off for this print, nothing is sent.
3. The print pauses, the owner gets a notification with the reason, and the Printers page shows the camera and until when
   to answer.
4. **Resume** goes on with the print, and the emergency pause stays on. **Leave it paused** turns it off, so nothing
   stops the print. **Stop** ends it.
5. After 10 minutes without an answer slicer stops the print, so that no hot nozzle stays alone.

- An agent can never start, resume, stop or move anything with it, or turn it on.
- It is stored in `guarded_prints`, so a restart of the server does not forget a paused print.
- When the pause does not work, the owner hears that at once, and the print is still stopped if it paused later.
- slicer sends the stop only while the printer reports `paused`. While it heats up to go on, a KE would hang.

## Print monitoring

slicer takes three photos, four seconds apart, and asks five questions about them: did a part come off, are there loose
strands, does a single strand stick up, is there a lump at the nozzle, and can the part be seen at all. Every answer is a number from 0 to 1.

- **How often** is up to the owner: every x minutes up to a layer, then every y minutes. A printer that does not tell its
  layer counts the first 20 minutes as the first layers. It does not look while the nozzle heats up.
- **From 0.7 on** an answer counts as a yes. slicer then looks a second time after 15 seconds, and sends one
  notification for each kind of problem and print when both agree. After three failed checks in a row it says that
  nobody looks.
- **It never touches the printer.** On the page "Checks" the owner says whether the photos show a problem, and slicer
  counts noticed problems and false alarms apart. "Cannot tell" does not count. Only when enough of those show that it is good, it makes sense to talk about a pause.
- **Close-ups.** Every photo goes out as an overview and as its two halves, enlarged and brightened. On the first real print
  a strand stood up from a part, and with overviews alone the model answered 0.06. The strand was about 60 of 1920
  pixels wide.
- **Ask again.** In developer mode a check can be asked again with its old photos, to compare questions. It changes
  nothing about the check. Photos from before the close-ups are smaller, so they show less than new ones.
- "Try it" in the settings makes one check at any time.

### TypeSafe

`src/vision/typesafe.ts` calls the model Jev over the
[System One API](https://docs.typesafe.ai/api/system-one). Its support for images is not finished, and every request has
to say so in a header. The version of the model is pinned, because another one may answer differently. For another
provider, write a second function like `judge` and pass it to `openCore`.

### What leaves the house

- The photos, without their upper part. The camera of the KE sees the room there. The owner chooses how much to cut off.
- The number of the layer and some words about how the camera stands. No name of the print, the printer or the owner.
- According to their terms, TypeSafe deletes requests at once only in a custom plan.

The key is in `slicer.db`, unencrypted, because the server needs it for every request. No answer of the API contains it.
Agents
read the checks with `get_checks`, photos included, but not the raw answers. They see no settings, start no check and
rate none.

The photos of the newest 300 checks stay in `data/inspections/`. They are not in the activity log.
