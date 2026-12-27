/// <reference lib="webworker" />
import { GcodeReader } from './gcode';

/** Reads G-code while it arrives. A long print has millions of lines, too many for the page itself. */
addEventListener('message', async ({ data: url }: MessageEvent<string>) => {
  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const gcode = new GcodeReader();
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + value).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) gcode.line(line);
    }
    gcode.line(rest);
    const toolpath = gcode.finish();
    postMessage({ toolpath }, [toolpath.ends.buffer, toolpath.shapes.buffer]);
  } catch (error) {
    postMessage({ error: (error as Error).message });
  }
});
