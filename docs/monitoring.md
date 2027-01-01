# Watching prints

A part that comes off the plate sticks to the nozzle, and the filament piles up around the hot end. Two parts of Seal
help against that. They are separate on purpose, and both are off until the owner turns them on.

| | Emergency pause | Print monitoring |
| --- | --- | --- |
| Who looks | An agent like Claude, over MCP | Seal, with a model by TypeSafe |
| What it may do | Pause one print | Send a notification, and pause when the owner allows it |
| Turned on | For each print again | In the settings, for all prints |
| Code | `src/core/guard.ts` | `src/core/inspections.ts`, `src/vision/` |

An agent used the emergency pause on the real printer on 2026-12-30, and it paused the print. The monitoring runs with a
real key since 2026-12-29. It missed the first two real problems, and was changed after that, see "A real failure".

On 2026-12-31 the monitoring paused a real print itself for the first time, after a part had come off. The first check
answered 0.93 for `loose` and 0.98 for `tangle`, the second one agreed, and the printer was paused 43 seconds after the
first. The check five minutes earlier missed it: the damage was in the photo already, but small and at the back of the
plate, with 0.53 and 0.40. **Not tried there yet:** the stop after 10 minutes, because the print was stopped in the web interface before.

All of this comes from one setup: an Ender-3 V3 KE with its own camera. On another printer the pause may take longer or not
work, and another camera may give other answers. Keep an eye on the printer. If it can detect failed prints itself, use that,
alone or together with Seal.

## Emergency pause

1. The owner ticks it when they start or confirm a print, or on the Printers page. It is good for exactly that file on
   that printer, and gone when another print starts or this one ends.
2. The agent looks at the camera, see the guide `watch-print`. When it sees a problem it calls `emergency_pause` with a
   reason. When it is off for this print, nothing is sent.
3. The print pauses, the owner gets a notification with the reason, and the Printers page shows the camera and until when
   to answer.
4. **Resume** goes on with the print, and the emergency pause stays on. **Leave it paused** turns it off, so nothing
   stops the print. **Stop** ends it. Pausing or resuming in Seal is an answer at once, also when the printer does not
   confirm the command in time. A resume at the display is one when the print runs again, or is paused at a later layer.
5. After 10 minutes without an answer Seal stops the print, so that no hot nozzle stays alone.

- An agent can never start, resume, stop or move anything with it, or turn it on.
- It is stored in `guarded_prints`, so a restart of the server does not forget a paused print.
- Renaming the printer keeps the original deadline. While the emergency pause is on or Seal has paused the print,
  you cannot change the printer's address, connection type or serial number. Removing the printer ends the emergency
  pause and cancels the automatic stop.
- When the pause does not work, the owner hears that at once, and the print is still stopped if it paused later.
- Seal sends the stop only while the printer reports `paused`. While it heats up to go on, a KE would hang.

## Print monitoring

Seal takes nine photos, a bit more than a second apart, keeps the sharpest, and asks five questions about them: did a part come off, are there loose
strands, does a single strand stick up, is there a lump at the nozzle, and can the part be seen at all. Every answer is a number from 0 to 1.
With several cameras it does that for each one, see below. Each photo is a request of its own. A problem counts when two photos show it, so the second highest answer
is the one of the check. For a loose part, for loose strands and to see the part, one photo is enough.

- **How many photos** each check sends is up to the owner, 1 to 5 from each camera. **2 is the default**, and for 4 or 5
  Seal takes three pictures for each one it keeps. With 1, a single photo decides about strands and lumps too.
- **How often** is up to the owner: every x minutes up to a layer, then every y minutes. A printer that does not tell its
  layer counts the first 20 minutes as the first layers.
- **It starts with the first layer.** Before that the printer reports `printing` while it heats up, levels and cleans
  its nozzle, and the plate is empty. The KE reports layer 0 until the first layer begins, and 1 from then on. For a
  printer that never tells its layer, it starts at 1 percent.
- **From 0.7 on** an answer counts as a yes, for loose strands from 0.5 on, see "A real failure". Seal then looks again every 15 seconds, up to three times, each time with
  new photos. The print head may hide the place in one of them. Only when one of these looks finds the same problem, it
  sends a notification. It does that once for each kind of problem and print, also when
  the server started again in between. After three failed checks in a row it says that
  nobody looks.
- **It pauses a print only when the owner ticked "Emergency pause" for it**, or for all prints when "Pause the print when a
  second check confirms the problem" is on in the settings. Both are off at first. The pause goes through `src/core/guard.ts`, so the owner has 10 minutes to answer, and then Seal stops the print. It
  does not let agents pause anything. The owner chooses which problems pause: at first a
  part that came off, many loose strands and a lump at the nozzle. A single strand only sends a notification, because it
  can be cut off later. When a part comes off after that, Seal still pauses. After a resume the same kind of problem does
  not pause that print again. When the pause fails, for example because the printer does not answer, the owner hears it
  once, and every later check that confirms the problem tries again, until the print was paused. When the owner allows the pause only after they heard about a problem, it still pauses.
- **Several cameras.** Seal reads them at the same time. Each one is judged on its own: the sharpest photos are chosen for each
  camera, and "two photos" means two of the same camera. Then the highest answer of all cameras counts, so one that sees a
  problem is enough. The second look may confirm it with another camera. That means more requests, and more chances for a
  false alarm, which was not measured. See [cameras](camera.md).
- **A camera that does not work** does not stop the check while another one does. It is stored with the check, and after three
  checks in a row the owner hears it, once for each print. A check only counts as failed when no camera works.
- **How good is it?** On the page "Checks" the owner says what the photos show: nothing, something harmless, or
  something that needs fixing. Seal counts noticed problems and false alarms apart. An alarm about something harmless is
  a false one, and "Cannot tell" does not count.
- **The model does not learn from these answers.** TypeSafe trains nothing with them. They are the measure for a better
  question, see below.
- **Close-ups.** Every photo goes out as an overview and as its two halves, enlarged and brightened. On the first real print
  a strand stood up from a part, and with overviews alone the model answered 0.06. The strand was about 60 of 1920
  pixels wide.
- **Ask again.** In developer mode a check can be asked again with its old photos, to compare questions. It changes
  nothing about the check. Photos from before the close-ups are smaller, so they show less than new ones.
- **Each job has its own checks.** The page "Checks" lists the jobs, and a job shows its checks also when it is done.
  They belong together by the file name on the printer, which ends with a part of the job id. Printing a job again adds
  to its checks.
- "Try it" in the settings makes one check at any time.

### TypeSafe

`src/vision/typesafe.ts` calls the model Jev over the
[System One API](https://docs.typesafe.ai/api/system-one). Its support for images is not finished, and every request has
to say so in a header. The version of the model is pinned, because another one may answer differently. For another
provider, write a second function like `judge` and pass it to `openCore`.

### A strand that matters

At first the model was only asked whether a strand sticks up. It answered yes for the fine strings between parts that every
print has, and the owner called those harmless. So the question now says what a yes and a no mean. Measured on
2026-12-30 with `jev-1.16.0` and the threshold 0.7:

| | Before | With the meaning | And with photos as examples |
| --- | --- | --- | --- |
| False alarms, 34 real checks, most of them picked because they had alarmed or scored high | 13 | 0 | 0 |
| False alarms, 81 other real checks | 0 | 0 | not tried |
| Highest answer there | 0.65 | 0.40 | not tried |
| Strands drawn into clean photos | 9 of 12 | 11 of 12 | 11 of 12 |

- Photos that the owner rated, sent along as examples, did not help on top, and cost more. So Seal does not send any.
- The owner rated only 16 of the 34, and none of the 81. The other loud ones were looked at in part, and showed only fine
  strings. All of these prints finished or went on without help.
- **Drawn strands are not real ones.** The only real problem so far is missed before and after, with 0.19 and 0.11. Its photos are
  blurred and small. When there are more photos that need fixing, measure again.

### A part that is loose

On 2026-12-30 a good print with long parts, placed diagonally on the plate, got up to 0.63 for `loose`, and an earlier one 0.74.
At that time all three photos went out in one request. The question named "tilted" and
"shifted" as signs, and between two photos the plate moves, so the same part shows up at
another place. Now a yes needs a sign that the part does not lie flat: a gap or a shadow under it, a raised corner, a part
on top of another one, or a place that changed compared to the other parts. Measured the same day with `jev-1.16.0` and the threshold 0.7:

| | Before | With the meaning |
| --- | --- | --- |
| False alarms, 67 real checks, 38 of them the ones that had scored highest | 2 | 0 |
| Highest answer there | 0.78 | 0.67 |
| Loose parts pasted into clean photos | 5 of 8 | 4 of 8 |

So the question alone is no clear gain. Then each photo was sent on its own, 39 good checks and the same eight pasted parts:

| Threshold 0.7 | Before | With the meaning |
| --- | --- | --- |
| Good checks where one of three photos is a yes | 3 | 1 |
| Good checks where two of three photos are a yes | 0 | 0 |
| Highest answer that two photos share | 0.60 | 0.56 |
| Pasted parts found, one photo each | 6 of 8 | 7 of 8 |

A high answer mostly comes from one of the three photos, and together they hide which one. The pasted parts are only a
stand-in: no photo of a part that really came loose was there to measure yet. Since then Seal asks about each photo on its own.
In developer mode the page "Checks" shows the answers of each photo.

### A real failure

On 2026-12-30 thin black parts came off the plate during a print. An agent saw it at 20:35 and used the emergency pause.
The monitoring had looked at 20:25 and 20:30, when the photos already showed it, and said nothing. The highest answers of
the three photos:

| | Good checks | 20:25 | 20:30 |
| --- | --- | --- | --- |
| `loose` | up to 0.62 | 0.69 | 0.67 |
| `tangle` | up to 0.22 | 0.50 | 0.54 |
| `strand` | up to 0.57 | 0.54 | 0.67 |

"Good" are the 70 other checks that asked about each photo on its own. The plate moves, so only one photo in each check
was sharp. The blurred ones of the same parts got 0.32 and 0.33 for `loose`. Two photos never agreed, and no answer
reached 0.7.

Four things changed after that:

- Seal takes nine photos and sends the sharpest, three at that time.
- One photo is enough for a loose part, like for loose strands.
- The question about loose parts says more about what a yes means: parts across each other, tilted, broken in pieces, or
  over the edge of the plate.
- Loose strands count from 0.5 on.

Then all 266 stored checks were asked again, each with its three old photos:

| | 262 good checks, the highest | 20:25 | 20:30 |
| --- | --- | --- | --- |
| `loose`, yes from 0.7 on | 0.73, then 0.67 | 0.75 | 0.74 |
| `tangle`, yes from 0.5 on | 0.36 | 0.60 | 0.56 |
| `strand`, yes from 0.7 on | 0.43 | | |
| `blob`, yes from 0.7 on | 0.52 | | |

Both checks of the failure are a yes now, and one good check of 262 is. Five minutes later the same print got 0.23. The
answers move a little each time: in four rounds the failure got 0.71 to 0.79 for `loose` and 0.39 to 0.61 for `tangle`,
and the good check 0.67 to 0.78.

- **This rests on one failure**, and the question was written with its photos at hand. The distance for `loose` is small.
- The clump could be seen from 20:15 on, and no question that was tried found it in the photos of 20:15 and 20:20.
- The old checks have only three photos, so the choice from nine was not measured on this failure.
- Larger close-ups, an earlier photo to compare with, and a general question whether the print failed did not help, or
  gave many false alarms.

### A second failure, and how many photos

The same thin black parts came loose again on 2026-12-30, at 21:21, with these changes running. The first check that saw it
had 0.81 for `loose` and 0.88 for `tangle`. The next one confirmed it, **29 seconds later**, and the notification went out. The
print did not pause, because the owner had not saved that setting. Settings are saved at once since then.

How many of the photos does it need? This takes the sharpest one, two or three of every stored check, without asking again:

| Photos | 307 good checks with an alarm | Highest `loose` / `tangle` / `strand` / `blob` in them | Checks of the two failures found |
| --- | --- | --- | --- |
| 1 | 2 | 0.57 / 0.20 / 0.73 / 0.70 | 7 of 7 |
| **2** | **0** | 0.58 / 0.29 / 0.40 / 0.51 | 7 of 7 |
| 3 | 1 | 0.73 / 0.36 / 0.43 / 0.52 | 7 of 7 |

So 2 is the default. A strand or a lump still has to show in both, and it costs a third less than 3. Four and five photos were not
measured. Both failures had the same parts and the same camera, and one of the 7 checks was close: 0.64 for `loose` and
0.51 for `tangle`. With 3 photos it had 0.79 and 0.85.

### What leaves the house

- The part of each photo that the owner chose, for every camera on its own. At first that is everything but the top 30 %,
  where the camera of the KE sees the room.
- The number of the layer and some words about how the camera stands. No name of the print, the printer or the owner.
- According to their terms, TypeSafe deletes requests at once only in a custom plan.

The key is in `seal.db`, unencrypted, because the server needs it for every request. No answer of the API contains it.
Agents
read the checks with `get_checks`, photos included, but not the raw answers. They see no settings, start no check and
rate none.

The photos stay in `data/inspections/` and go with their job, see "Old jobs" in the settings. Without that, or when
the jobs are new, Seal still keeps only the newest 3000 checks. They are not in the activity log.
