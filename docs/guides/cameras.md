# Use your own camera

A webcam, a network camera or an old phone can watch your printer too. A printer can have up to three cameras, so you see it
from several sides.

**I haven't tried this with a real camera yet,** only with simulated ones. If you do, [tell me](https://github.com/lorenzh/seal/issues)
how it went.

## Add it

1. Open Settings, then Cameras, and choose "Add camera".
2. Give it a name, like "Left side". Agents see that name, but never the address.
3. Enter the address of its picture. It has to lead to a JPEG or an MJPEG stream.
4. Choose "Test camera". You see the picture before you save.
5. Set how much to cut off at the top for the monitoring, if the camera sees your room there.

<p>
<img src="../../site/shots/guides/cameras-desktop.webp" alt="The Cameras page in the settings, with two cameras" width="640">
<img src="../../site/shots/guides/cameras-phone.webp" alt="The Cameras page on a phone" width="195">
</p>

A USB webcam needs a small program that sends its pictures, and an RTSP camera does too.
[How to set that up](../camera.md#usb-webcam)

## Choose which printer it watches

Open Printers, then "Edit printer", and tick the camera under "Cameras". The one that you tick first is shown first.

<p>
<img src="../../site/shots/guides/camera-picks-desktop.webp" alt="The cameras of a printer: the built-in one and two others to tick" width="640">
<img src="../../site/shots/guides/camera-picks-phone.webp" alt="The cameras of a printer on a phone" width="195">
</p>

If there is more than one, you switch between them above the picture.

## With the print monitoring

Seal looks through every camera that's ticked, and one that sees a problem is enough. Two cameras cost twice as much, and each one can
raise a false alarm.

Put the camera where it sees the whole plate from the front and a bit from above, with some light. Then use "Try it" in the settings of
the [monitoring](watch-a-print.md) and look at a few checks before you let it pause a print.

Don't let one camera watch two printers if Seal may pause prints. It can't tell which printer has the problem.

## Remove it

Untick it at the printer first. Then open it in Settings under Cameras and delete it.
