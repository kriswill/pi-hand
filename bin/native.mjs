import { closeSync, openSync, readSync } from 'node:fs';

// Check the executable header, not just its extension and permission bits.
// This is a format check, not verification of the binary's provenance.
export function matchesTarget(path, os, cpu) {
  if (cpu !== 'x64' && cpu !== 'arm64') return false;
  const arm = cpu === 'arm64';
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(64);
    if (readSync(fd, header, 0, header.length, 0) !== header.length) return false;
    if (os === 'linux') return header.readUInt32BE(0) === 0x7f454c46 && header[4] === 2 && header[5] === 1 &&
      header.readUInt16LE(18) === (arm ? 0xb7 : 0x3e);
    if (os === 'darwin') return arm && header.readUInt32LE(0) === 0xfeedfacf &&
      header.readUInt32LE(4) === 0x0100000c;
    if (os !== 'win32' || header.readUInt16LE(0) !== 0x5a4d) return false;
    const offset = header.readUInt32LE(0x3c);
    return readSync(fd, header, 0, 6, offset) === 6 && header.readUInt32LE(0) === 0x4550 &&
      header.readUInt16LE(4) === (arm ? 0xaa64 : 0x8664);
  } finally { closeSync(fd); }
}
