// ---------------------------------------------------------------------------
// Duplicate detection
//
// A name collision means either "same document downloaded again" or "different
// document that happens to share a name". Only the first is safe to discard, so
// anything that can't be compared with confidence is treated as different.
// ---------------------------------------------------------------------------

import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { basename, join } from 'path';

// A page with less text than this is compared by its images too: it may be a scan,
// where text such as "Scanned with ..." says nothing about the actual content, or
// a back page that a bank renders as a blank image.
const MIN_TEXT_CHARS = 50;

const IMAGE_TIMEOUT_MS = 5000;

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
]);

interface DecodedImage {
  width: number;
  height: number;
  data?: Uint8Array | Uint8ClampedArray | null;
}

// pdf.js decodes images in the background and never settles for one it can't
// deliver, so give up after a while rather than hang.
function decodedImage(page: PDFPageProxy, id: string): Promise<DecodedImage | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), IMAGE_TIMEOUT_MS);
    const store = id.startsWith('g_') ? page.commonObjs : page.objs;
    store.get(id, (image: DecodedImage | null) => {
      clearTimeout(timer);
      resolve(image);
    });
  });
}

// A hash of each image's pixels, or null if any image on the page can't be read.
async function imageHashes(page: PDFPageProxy): Promise<string[] | null> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const hashes: string[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    if (fnArray[i] === OPS.paintImageXObjectRepeat) return null;
    if (!IMAGE_OPS.has(fnArray[i])) continue;
    // The argument is an object id, an image, or a mask whose data is an object id.
    const arg = argsArray[i][0];
    const id = typeof arg === 'string' ? arg : arg.data;
    const image: DecodedImage | null = typeof id === 'string' ? await decodedImage(page, id) : arg;
    if (!image?.data) return null;
    hashes.push(
      createHash('sha256').update(`${image.width}x${image.height}:`).update(image.data).digest('hex')
    );
  }
  return hashes;
}

// Text, form values, and (on pages with little text) images of every page, or null
// when they can't identify the document.
async function fingerprint(data: Buffer): Promise<string | null> {
  const task = getDocument({ data: new Uint8Array(data), verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    let hasContent = false;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      const text = (items as Array<{ str?: string }>).map(item => item.str ?? '').join(' ');
      let images: string[] = [];
      if (text.replace(/\s/g, '').length < MIN_TEXT_CHARS) {
        const hashes = await imageHashes(page);
        if (!hashes) return null;
        images = hashes;
      }
      // Filled-in form values aren't part of the page text.
      const fields = (await page.getAnnotations())
        .filter(a => a.fieldName !== undefined)
        .map(a => [a.fieldName, a.fieldValue]);
      hasContent ||= text.trim() !== '' || images.length > 0;
      pages.push(JSON.stringify([text, fields, images]));
    }
    return hasContent ? pages.join('\n') : null;
  } catch {
    return null;
  } finally {
    await task.destroy();
  }
}

/** Finds an existing `name.pdf` or `name (N).pdf` in dir with the same content as source. */
export async function findDuplicate(source: string, dir: string, name: string): Promise<string | null> {
  if (!existsSync(dir)) return null;

  const isCandidate = (file: string): boolean => {
    if (file === `${name}.pdf`) return true;
    return file.startsWith(`${name} (`) && /^\(\d+\)\.pdf$/.test(file.slice(name.length + 1));
  };
  const candidates = readdirSync(dir).filter(isCandidate).sort();
  if (!candidates.length) return null;

  const self = statSync(source, { bigint: true });
  const sourceData = readFileSync(source);
  let sourcePrint: string | null | undefined;

  for (const file of candidates) {
    const path = join(dir, file);
    let data: Buffer;
    try {
      const stat = statSync(path, { bigint: true });
      if (stat.dev === self.dev && stat.ino === self.ino) continue;
      data = readFileSync(path);
    } catch {
      continue; // e.g. an iCloud file that can't be downloaded right now
    }
    if (data.equals(sourceData)) return path;

    if (sourcePrint === undefined) sourcePrint = await fingerprint(sourceData);
    if (sourcePrint !== null && sourcePrint === await fingerprint(data)) return path;
  }
  return null;
}

type Run = (command: string, args: string[]) => unknown;
const runQuietly: Run = (command, args) => execFileSync(command, args, { stdio: 'ignore' });

/**
 * Moves a duplicate to the macOS Trash and posts a notification naming the kept file.
 * Returns false, leaving the file in place, when the Trash isn't available
 * (/usr/bin/trash ships with macOS 15 and later).
 */
export function trashDuplicate(
  source: string,
  existing: string,
  run: Run = runQuietly,
  platform: string = process.platform
): boolean {
  if (platform !== 'darwin') return false;
  try {
    run('/usr/bin/trash', ['-s', source]);
  } catch {
    return false;
  }
  try {
    // The message is passed as an argument so a filename can't inject AppleScript.
    run('/usr/bin/osascript', [
      '-e', 'on run argv',
      '-e', 'display notification (item 1 of argv) with title "pdfnamer: duplicate moved to Trash"',
      '-e', 'end run',
      `Already have ${basename(existing, '.pdf')}`,
    ]);
  } catch {
    /* the notification is a courtesy; the log still records the duplicate */
  }
  return true;
}
