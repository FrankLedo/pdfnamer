// ---------------------------------------------------------------------------
// Duplicate detection
//
// A name collision means either "same document downloaded again" or "different
// document that happens to share a name". Only the first is safe to discard, so
// two files match only when everything drawn on every page matches, and anything
// that can't be compared with confidence is treated as different.
// ---------------------------------------------------------------------------

import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'fs';
import { createRequire } from 'module';
import { basename, dirname, join, parse } from 'path';

const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

const OBJECT_TIMEOUT_MS = 5000;

// Fonts, images, masks, and patterns are referenced by ids like these. The ids
// depend on load order, so they are replaced by a hash of what they refer to.
const OBJECT_ID = /^(?:g_d\d+_(?:f\d+|s\d+|img_p\w+)|(?:img|mask|pattern)_p\w+)$/;

// Operators, besides showText, that put something visible on the page.
const DRAWS = new Set<number>([
  OPS.constructPath, OPS.shadingFill, OPS.paintImageXObject,
  OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
]);

class NotComparable extends Error {}

const sha256 = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');

// pdf.js delivers fonts and images in the background and never settles for one it
// can't deliver, so give up after a while rather than hang.
function pageObject(page: PDFPageProxy, id: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new NotComparable(`timed out on ${id}`)), OBJECT_TIMEOUT_MS);
    (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, (object: unknown) => {
      clearTimeout(timer);
      resolve(object);
    });
  });
}

async function describeObject(page: PDFPageProxy, id: string, seen: Map<string, string>): Promise<string> {
  const known = seen.get(id);
  if (known) return known;

  const object = await pageObject(page, id);
  let content: unknown;
  if (id.includes('pattern_')) {
    content = object;
  } else if (id.includes('img_') || id.includes('mask_')) {
    content = object?.data && [object.width, object.height, object.kind, object.data];
  } else if (object?.isType3Font) {
    content = object.charProcOperatorList;
  } else {
    // A font that isn't embedded is identified by its name alone.
    content = object?.data ?? (object?.missingFile && object.name);
  }
  if (!content) throw new NotComparable(`no content for ${id}`);

  const hash = sha256(JSON.stringify(await describe(page, content, seen)));
  seen.set(id, hash);
  return hash;
}

// Converts drawing arguments to plain JSON with binary data and objects hashed.
async function describe(page: PDFPageProxy, value: unknown, seen: Map<string, string>): Promise<unknown> {
  if (typeof value === 'string') return OBJECT_ID.test(value) ? describeObject(page, value, seen) : value;
  if (typeof value !== 'object' || value === null) return value;
  if (ArrayBuffer.isView(value)) return sha256(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  if (value instanceof ArrayBuffer) return sha256(new Uint8Array(value));
  if (value instanceof Map || value instanceof Set) return describe(page, [...value], seen);
  const out: unknown[] = [];
  for (const [key, item] of Object.entries(value)) {
    out.push(Array.isArray(value) ? await describe(page, item, seen) : [key, await describe(page, item, seen)]);
  }
  return out;
}

// A hash of everything drawn in the PDF, or null when it can't all be compared.
async function fingerprint(data: Buffer): Promise<string | null> {
  const task = getDocument({
    data: new Uint8Array(data),
    verbosity: 0,
    stopAtErrors: true, // fail rather than silently skip content
    fontExtraProperties: true, // keep the font data
    wasmUrl: join(pdfjsDir, 'wasm/'),
    cMapUrl: join(pdfjsDir, 'cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: join(pdfjsDir, 'standard_fonts/'),
  });
  try {
    const doc = await task.promise;
    const info = (await doc.getMetadata()).info as { IsXFAPresent?: boolean; IsSignaturesPresent?: boolean };
    // These hold content that isn't drawn on any page.
    if (info.IsXFAPresent || info.IsSignaturesPresent || (await doc.getAttachments())) return null;

    const hash = createHash('sha256');
    const layers = [...(await doc.getOptionalContentConfig())] as Array<[string, { visible: boolean }]>;
    hash.update(JSON.stringify(layers.map(([id, layer]) => [id, layer.visible])));
    let hasContent = false;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { fnArray, argsArray } = await page.getOperatorList();
      const seen = new Map<string, string>();
      for (let op = 0; op < fnArray.length; op++) {
        hash.update(JSON.stringify([fnArray[op], await describe(page, argsArray[op], seen)]));
        hasContent ||= DRAWS.has(fnArray[op]) || (fnArray[op] === OPS.showText && argsArray[op][0].length > 0);
      }
      const annotations = await page.getAnnotations();
      // An attached file or a signature isn't drawn, and the checks above miss these.
      if (annotations.some(a => a.subtype === 'FileAttachment' || a.fieldType === 'Sig')) return null;
      hash.update(JSON.stringify([
        'page', page.view, page.rotate,
        annotations.map(a => [a.subtype, a.rect, a.fieldName, a.fieldValue, a.contentsObj?.str]),
      ]));
      page.cleanup(); // free decoded images, which add up quickly in long scans
    }
    return hasContent ? hash.digest('hex') : null;
  } catch {
    return null;
  } finally {
    await task.destroy();
  }
}

/**
 * Finds an existing `name.pdf` or `name (N).pdf` in dir with the same content as
 * source. Files that can't be read (e.g. iCloud files that can't be downloaded
 * right now) never match.
 */
export async function findDuplicate(source: string, dir: string, name: string): Promise<string | null> {
  const isCandidate = (file: string): boolean => {
    if (file === `${name}.pdf`) return true;
    return file.startsWith(`${name} (`) && /^\(\d+\)\.pdf$/.test(file.slice(name.length + 1));
  };
  const read = (path: string) => {
    try {
      const { dev, ino } = statSync(path, { bigint: true });
      return { id: `${dev}:${ino}`, data: readFileSync(path) };
    } catch {
      return null;
    }
  };

  let candidates: string[];
  try {
    candidates = readdirSync(dir).filter(isCandidate).sort();
  } catch {
    return null; // missing or unlistable
  }
  if (!candidates.length) return null;

  const original = read(source);
  if (!original) return null;
  let sourcePrint: string | null | undefined;

  for (const file of candidates) {
    const path = join(dir, file);
    const existing = read(path);
    if (!existing || existing.id === original.id) continue;
    if (existing.data.equals(original.data)) return path;

    if (sourcePrint === undefined) sourcePrint = await fingerprint(original.data);
    if (sourcePrint !== null && sourcePrint === await fingerprint(existing.data)) return path;
  }
  return null;
}

type Run = (command: string, args: string[]) => unknown;
const runQuietly: Run = (command, args) => execFileSync(command, args, { stdio: 'ignore', timeout: 30_000 });

// Moves source into a Duplicates folder beside it, without overwriting anything there.
function moveToDuplicatesFolder(source: string): string {
  const dir = join(dirname(source), 'Duplicates');
  mkdirSync(dir, { recursive: true });
  const { name, ext } = parse(source);
  let target = join(dir, `${name}${ext}`);
  for (let n = 2; existsSync(target); n++) target = join(dir, `${name} (${n})${ext}`);
  renameSync(source, target);
  return target;
}

function notify(title: string, message: string, run: Run): void {
  try {
    // Passed as arguments so a filename can't inject AppleScript.
    run('/usr/bin/osascript', [
      '-e', 'on run argv',
      '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e', 'end run',
      title, message,
    ]);
  } catch {
    /* a courtesy; the log still records the duplicate */
  }
}

/**
 * Moves a duplicate to the macOS Trash, or to a Duplicates folder beside it when
 * the Trash isn't available: macOS denies it to background jobs such as the folder
 * watcher, and /usr/bin/trash ships only with macOS 15 and later. Then posts a
 * notification naming the kept file. Returns what happened, for the log.
 */
export function setAsideDuplicate(
  source: string,
  existing: string,
  run: Run = runQuietly,
  platform: string = process.platform
): string {
  const isMac = platform === 'darwin';
  let place = 'Trash';
  let outcome = 'moved to Trash';
  try {
    if (!isMac) throw new Error('no Trash');
    run('/usr/bin/trash', ['-s', source]);
  } catch {
    try {
      outcome = `moved to ${moveToDuplicatesFolder(source)}`;
      place = 'Duplicates folder';
    } catch {
      return 'left in place';
    }
  }
  if (isMac) notify(`Duplicate moved to ${place}`, `Already have ${basename(existing, '.pdf')}`, run);
  return outcome;
}
