# Cameras

Seal uses the camera in the printer when there is one that it can read, see the table in [printing](printing.md). For
every other printer, or for more angles, use cameras of your own:

1. Settings, Cameras, "Add camera". "Test camera" shows a picture before you save.
2. Settings, Printers, choose the printer, Cameras: tick the ones that watch this printer. That is saved at once.

A printer can have up to three cameras, the built-in one included, or none. The live view and the page of a print request
show one at a time, with a switch, and start with the one that you ticked first. Agents get a picture of each one with its
name, and the print monitoring looks through all of them.

One camera can watch several printers. **Then the monitoring could pause the wrong print**, because it cannot tell whose
part came off. A camera that a printer uses cannot be deleted: untick it there first.

| Camera | What to enter |
| --- | --- |
| Sends a JPEG, like many network cameras or a phone with a webcam app | The address of the picture |
| MJPEG stream | The address of the stream. Seal takes one picture from it and hangs up |
| USB webcam | A small program on the computer it is connected to, see below |
| RTSP | go2rtc in between, see below |

- Use the address in your network. In Docker, `localhost` is the container and not your computer.
- 1280 x 720 or 1920 x 1080 is enough. More only takes longer. A picture may have up to 10 MB.
- A user and a password go into the address, like `http://user:password@192.0.2.30/snapshot`. Seal signs in with Basic. A
  camera that wants Digest does not work, and neither does an address that leads on to another one, or HTTPS with a
  certificate that nobody signed.
- **Not tried with a real camera yet.** It ran against simulated ones in `test/`.

## USB webcam

[µStreamer](https://github.com/pikvm/ustreamer) sends the pictures of a webcam, and Debian has it as a package. On the
computer with the webcam:

```bash
sudo apt install ustreamer
ustreamer --device=/dev/video0 --resolution=1280x720 --host=0.0.0.0 --port=8080
```

Enter `http://192.0.2.30:8080/snapshot`, with the address of that computer. With `--host=0.0.0.0` everyone in your
network can see the camera.

## RTSP

[go2rtc](https://github.com/AlexxIT/go2rtc) turns RTSP into pictures. Its `go2rtc.yaml`, with ffmpeg for the JPEG:

```yaml
streams:
  printer:
    - rtsp://user:password@192.0.2.31/stream
    - ffmpeg:printer#video=mjpeg
```

Enter `http://192.0.2.30:1984/api/frame.jpeg?src=printer`. Everyone in your network can open go2rtc, unless you change
that in its settings.

## With the print monitoring

**The monitoring was only measured with the camera of an Ender-3 V3 KE**, see [monitoring](monitoring.md). Another camera
can give other answers. These things help:

- It stands still, sees the whole plate from the front and a bit from above, and has light.
- Little of the room is in the picture. Choose for each camera which area of it the monitoring may see, on its page in the
  settings. The rest is never sent. The camera in a printer has such a page too, and nothing else can be changed there.
  A tick there crops the live view in the same way. The server still sends the whole picture, and agents get it.
- The area has the whole plate and the print head in it, and is at least 20 % wide and high. At first it is everything
  but the top 30 %. How much a tight area helps or hurts was not measured. When the camera moves, it has to be chosen again.
- "Try it" in the settings of the monitoring makes one check. Look at some checks of good prints before you let it pause.

The model hears that such a camera can stand anywhere, and for a camera in the printer that it sits at the front.

**More cameras cost more and can be wrong more often.** Seal asks about each camera on its own, so two cameras are twice
the requests, and the number of photos for each check counts for each one. One camera that sees a problem is enough, so each one is another chance for a false alarm. How much
that changes was not measured.

When a camera does not work, the check goes on with the others, and the page "Checks" says so. After three checks in a row
without it you get a notification, once for each print.

## What stays secret

The address can contain a password, so it is like the secret of a printer: in `seal.db`, unencrypted, and only the owner
sets it. The API gives back only the host, and that only to the owner. Agents see the names of the cameras and their
photos. Errors do not say where a camera is, and the camera hears nothing about the printer. A [backup](backup.md) leaves the
addresses out.
