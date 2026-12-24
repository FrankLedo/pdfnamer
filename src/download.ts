// The folder watcher fires when a file appears, not when it is finished, and
// nothing runs pdfnamer again once the rest arrives. So wait for each file here.

import { closeSync, fstatSync, openSync, readSync } from 'fs';
import { setTimeout as sleep } from 'timers/promises';

// complete: ends with a PDF end marker. unmarked: has none, so part of it may be
// missing. cut off: known to be missing its end, or gone.
export type Download = 'complete' | 'unmarked' | 'cut off';

const POLL_MS = 500;
const SETTLED_MS = 2000;   // no changes for this long, with an end marker
const STALLED_MS = 30000;  // the same without one, so a pause isn't taken for the end
const LIMIT_MS = 300000;   // longest wait for any one file

function look(path: string): { state: Download; size: number; mtimeMs: number } {
  const fd = openSync(path, 'r');
  try {
    const { size, mtimeMs } = fstatSync(fd);
    const read = (from: number): string => {
      const part = Buffer.alloc(Math.min(size, 1024));
      return part.toString('latin1', 0, readSync(fd, part, 0, part.length, from));
    };
    const head = read(0);
    const tail = read(Math.max(0, size - 1024));
    // A fast-web-view PDF has an end marker near the front, but states its length.
    // Allow a few missing bytes, such as a dropped final newline.
    const length = head.includes('/Linearized') ? Number(head.match(/\/L\s+(\d+)/)?.[1] ?? 0) : 0;
    const state = size === 0 || size < length - 8 ? 'cut off' : tail.includes('%%EOF') ? 'complete' : 'unmarked';
    return { state, size, mtimeMs };
  } finally {
    closeSync(fd);
  }
}

async function waitForDownload(path: string): Promise<Download> {
  const started = Date.now();
  let last = '';
  let changed = started;
  try {
    for (;;) {
      const { state, size, mtimeMs } = look(path);
      const now = Date.now();
      if (`${size} ${mtimeMs}` !== last) {
        last = `${size} ${mtimeMs}`;
        changed = Math.min(now, mtimeMs);
      }
      if (now - changed >= (state === 'complete' ? SETTLED_MS : STALLED_MS)) return state;
      if (now - started >= LIMIT_MS) return 'cut off';
      await sleep(POLL_MS);
    }
  } catch {
    return 'cut off';
  }
}

// Yields each file once it is ready, so a slow download doesn't hold up the rest.
export async function* downloads(paths: string[]): AsyncGenerator<{ path: string; state: Download }> {
  const ready: Array<{ path: string; state: Download }> = [];
  let wake = () => {};
  for (const path of paths) {
    void waitForDownload(path).then((state) => { ready.push({ path, state }); wake(); });
  }
  for (let left = paths.length; left > 0; left--) {
    while (ready.length === 0) await new Promise<void>((resolve) => { wake = resolve; });
    yield ready.shift()!;
  }
}
