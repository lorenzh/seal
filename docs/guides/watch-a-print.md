# Watch a print

Seal can help you notice when a print goes wrong. There are two ways, and both are off at first.

**Don't rely on them.** I've only tested the emergency pause with my own setup, an Ender-3 V3 KE and its camera. Keep an eye
on your print. If your printer can detect failed prints itself, use that.

Both need a camera. If your printer has none that Seal can use, [add your own](cameras.md).

## Let your agent watch

1. Tick "Emergency pause" when you start the print, or on the Printers page while it runs.
2. Ask your agent: "Watch the print."

If something looks wrong, the agent may pause this one print without asking you. It can't resume it.

## Let Seal check the photos

Seal can send photos of the print to a model by [TypeSafe](https://typesafe.ai). For that you need an account there and an API key.
The photos leave your home, without your name and without the name of the print.

1. Open Settings, then "Print monitoring", and enter the API key.
2. Open Settings, then Cameras, and [choose the area](cameras.md#choose-what-the-monitoring-sees) of the picture that Seal may send. The camera may see your room.
3. Choose "Check" with the name of your printer to try it once.
4. Turn on "Check every print".
5. Choose how often Seal looks. The first layers can get their own rhythm, because parts often come loose there.

<p>
<img src="../../site/shots/guides/monitoring-desktop.webp" alt="The settings of the print monitoring" width="640">
<img src="../../site/shots/guides/monitoring-phone.webp" alt="The print monitoring on a phone" width="195">
</p>

"Photos for each check" is 2 at first. [Why 2](../monitoring.md#a-second-failure-and-how-many-photos)

Now you get a notification when a second check confirms a problem. If Seal should pause the print too, turn that on and choose the
problems. Without it, Seal pauses only a print that has the emergency pause.

## When a print was paused

You get a notification. Look at the printer or the camera, then choose on the Printers page:

- **Resume** when everything is fine.
- **Stop** when the print failed.
- **Leave it paused** when you need more time.

If you do nothing for 10 minutes, Seal stops the print.

## See what it saw

"Checks" on the Printers page shows every photo and answer. [What I measured so far](../monitoring.md)
