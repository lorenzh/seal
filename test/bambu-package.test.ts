import { expect, test } from 'bun:test';
import { unzipSync, zipSync } from 'fflate';
import { replaceGcode } from '../src/core/slice.ts';

const text = (content: string) => new TextEncoder().encode(content);
const read = (content?: Uint8Array) => new TextDecoder().decode(content);

test('puts other G-code with its checksum into the package, and leaves the rest', () => {
  const made = zipSync({
    'Metadata/plate_1.gcode': text('G28\n'),
    'Metadata/plate_1.gcode.md5': text('OLD'),
    'Metadata/slice_info.config': text('<config/>'),
  });
  const files = unzipSync(replaceGcode(made, 'G28\nM400 U1\n'));
  expect(read(files['Metadata/plate_1.gcode'])).toBe('G28\nM400 U1\n');
  const checksum = new Bun.CryptoHasher('md5').update('G28\nM400 U1\n').digest('hex');
  expect(read(files['Metadata/plate_1.gcode.md5'])).toBe(checksum.toUpperCase());
  expect(read(files['Metadata/slice_info.config'])).toBe('<config/>');
  expect(() => replaceGcode(zipSync({ other: text('') }), 'G28')).toThrow('no G-code');
});
