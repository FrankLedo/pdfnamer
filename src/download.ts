import { closeSync, fstatSync, openSync, readSync } from 'fs';
import { setTimeout as sleep } from 'timers/promises';

const POLL_MS = 500;
const QUIET_MS = 3000;

// Size, modification time, and whether the PDF's end marker has arrived.
function look(path: string): { state: string; ended: boolean } {
  const fd = openSync(path, 'r');
  try {
    const { size, mtimeMs } = fstatSync(fd);
    const tail = Buffer.alloc(Math.min(size, 1024));
    readSync(fd, tail, 0, tail.length, size - tail.length);
    return { state: `${size} ${mtimeMs}`, ended: tail.includes('%%EOF') };
  } finally {
    closeSync(fd);
  }
}

// Waits for a PDF that is still being written: until its end marker arrives, or
// it stops changing for QUIET_MS. The folder watcher fires when a file appears,
// not when it is finished, so nothing would run pdfnamer again later.
export async function waitForDownload(path: string): Promise<void> {
  let last = '';
  let quietSince = Date.now();
  for (;;) {
    const { state, ended } = look(path);
    if (ended) return;
    if (state !== last) {
      last = state;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= QUIET_MS) {
      return;
    }
    await sleep(POLL_MS);
  }
}
