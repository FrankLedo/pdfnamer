import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readdirSync, rmSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findDuplicate, trashDuplicate } from '../dist/duplicates.js';

const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const BODY = 'Acme Power statement for service at the usual address, thank you for your business.';

// Minimal one-page PDF. `id` changes the bytes without changing the page;
// `image` is the gray value (one character) of a 1x1 image to paint, `mask`
// makes that an 8x1 stencil mask (Chase's blank back pages are one); `field` adds a filled form field.
function pdf(text, { id = '0', image, mask, field } = {}) {
  const content = `BT /F1 6 Tf 20 700 Td (${text}) Tj ET${image ? ' q 100 0 0 100 0 0 cm /Im1 Do Q' : ''}`;
  const objs = [
    `<< /Type /Catalog /Pages 2 0 R${field ? ' /AcroForm << /Fields [7 0 R] >>' : ''} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << /Im1 6 0 R >> >>${field ? ' /Annots [7 0 R]' : ''} >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /XObject /Subtype /Image /Width ${mask ? 8 : 1} /Height 1 ${mask ? '/ImageMask true /BitsPerComponent 1' : '/ColorSpace /DeviceGray /BitsPerComponent 8'} /Length 1 >>\nstream\n${image ?? 'A'}\nendstream`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (f) /V (${field ?? ''}) /Rect [0 0 100 20] >>`,
  ];
  let out = `%PDF-1.4\n%${id}\n`;
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

function workspace(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'pdfnamer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  return dir;
}

const find = (dir, src = 'new.pdf') => findDuplicate(join(dir, src), dir, 'Bill');

test('finds a byte-identical copy, even when it has no readable text', async (t) => {
  const dir = workspace(t, { 'new.pdf': 'scan', 'Bill.pdf': 'scan' });
  assert.equal(await find(dir), join(dir, 'Bill.pdf'));
});

test('finds a regenerated copy whose bytes differ but text matches', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf(BODY, { id: '1' }), 'Bill.pdf': pdf(BODY, { id: '2' }) });
  assert.equal(await find(dir), join(dir, 'Bill.pdf'));
});

test('checks numbered copies, including after a gap', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf(BODY), 'Bill.pdf': pdf(BODY + ' Other'), 'Bill (3).pdf': pdf(BODY) });
  assert.equal(await find(dir), join(dir, 'Bill (3).pdf'));
});

test('ignores identical files filed under a different name', async (t) => {
  const dir = workspace(t, { 'new.pdf': 'scan', 'Bill (draft).pdf': 'scan', 'Bill 2.pdf': 'scan' });
  assert.equal(await find(dir), null);
});

test('different text is not a duplicate', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf(BODY), 'Bill.pdf': pdf(BODY + ' Amount 12') });
  assert.equal(await find(dir), null);
});

test('scans with the same caption but different images are not duplicates', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf('Scanned', { image: 'A' }), 'Bill.pdf': pdf('Scanned', { image: 'B' }) });
  assert.equal(await find(dir), null);
});

test('image pages with the same pixels are duplicates', async (t) => {
  const dir = workspace(t, {
    'new.pdf': pdf('Scanned', { id: '1', image: 'A' }),
    'Bill.pdf': pdf('Scanned', { id: '2', image: 'A' }),
  });
  assert.equal(await find(dir), join(dir, 'Bill.pdf'));
});

test('stencil-mask images are compared by their pixels', async (t) => {
  const scan = (id, image) => pdf('', { id, image, mask: true });
  const dir = workspace(t, { 'new.pdf': scan('1', 'A'), 'Bill.pdf': scan('2', 'B') });
  assert.equal(await find(dir), null);
  writeFileSync(join(dir, 'Bill (2).pdf'), scan('3', 'A'));
  assert.equal(await find(dir), join(dir, 'Bill (2).pdf'));
});

test('forms filled in differently are not duplicates', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf(BODY, { field: 'Ann' }), 'Bill.pdf': pdf(BODY, { field: 'Bob' }) });
  assert.equal(await find(dir), null);
});

test('unreadable PDFs with different bytes are not duplicates', async (t) => {
  const dir = workspace(t, { 'new.pdf': 'junk1', 'Bill.pdf': 'junk2' });
  assert.equal(await find(dir), null);
});

test('a file is never a duplicate of itself', async (t) => {
  const dir = workspace(t, { 'Bill (2).pdf': 'scan' });
  linkSync(join(dir, 'Bill (2).pdf'), join(dir, 'new.pdf'));
  assert.equal(await find(dir, 'Bill (2).pdf'), null);
  assert.equal(await find(dir), null);
});

test('a missing target folder has no duplicates', async (t) => {
  const dir = workspace(t, { 'new.pdf': 'scan' });
  assert.equal(await findDuplicate(join(dir, 'new.pdf'), join(dir, 'nope'), 'Bill'), null);
});

test('trashDuplicate trashes the new file, then notifies with the kept name', () => {
  const calls = [];
  const run = (cmd, args) => calls.push([cmd, args]);
  assert.equal(trashDuplicate('/d/new.pdf', '/f/Bill "x".pdf', run, 'darwin'), true);
  assert.deepEqual(calls[0], ['/usr/bin/trash', ['-s', '/d/new.pdf']]);
  assert.equal(calls[1][0], '/usr/bin/osascript');
  assert.equal(calls[1][1].at(-1), 'Already have Bill "x"');
});

test('trashDuplicate reports failure without notifying when the Trash is unavailable', () => {
  let calls = 0;
  const fail = () => { calls++; throw new Error('no'); };
  assert.equal(trashDuplicate('/d/new.pdf', '/f/Bill.pdf', fail, 'darwin'), false);
  assert.equal(calls, 1);
  assert.equal(trashDuplicate('/d/new.pdf', '/f/Bill.pdf', fail, 'linux'), false);
  assert.equal(calls, 1);
});

test('trashDuplicate still succeeds when only the notification fails', () => {
  const run = (cmd) => { if (cmd.endsWith('osascript')) throw new Error('no'); };
  assert.equal(trashDuplicate('/d/new.pdf', '/f/Bill.pdf', run, 'darwin'), true);
});

function runCli(t, { first, second, config = {}, args = [] }) {
  const dir = workspace(t, { 'acme_new.pdf': second });
  const out = join(dir, 'out');
  const cfg = join(dir, 'config.json');
  writeFileSync(cfg, JSON.stringify({
    output_path: `${out}/{date} - {company}`,
    companies: [{ name: 'Acme', filename_patterns: ['acme_*'] }],
    ...config,
  }));
  const cli = (...a) => execFileSync(process.execPath, [CLI, '-c', cfg, ...a], { encoding: 'utf8' });
  writeFileSync(join(dir, 'acme_first.pdf'), first);
  cli(join(dir, 'acme_first.pdf'));
  const log = cli(...args, join(dir, 'acme_new.pdf'));
  return { log, filed: readdirSync(out).sort(), sourceLeft: existsSync(join(dir, 'acme_new.pdf')) };
}
const DATED = `${BODY} Statement Date: 2026-01-02`;

test('CLI: "duplicates": "leave" reports a repeat download and files nothing', (t) => {
  const r = runCli(t, { first: pdf(DATED), second: pdf(DATED, { id: '9' }), config: { duplicates: 'leave' } });
  assert.match(r.log, /DUPLICATE\s+acme_new\.pdf/);
  assert.match(r.log, /0 renamed, 0 unchanged, 0 skipped, 1 duplicate/);
  assert.deepEqual(r.filed, ['2026-01-02 - Acme.pdf']);
  assert.equal(r.sourceLeft, true);
});

test('CLI: --dry-run reports a duplicate without touching it', (t) => {
  const r = runCli(t, { first: pdf(DATED), second: pdf(DATED), args: ['--dry-run'] });
  assert.match(r.log, /DUPLICATE\s+acme_new\.pdf/);
  assert.equal(r.sourceLeft, true);
});

test('CLI: a different document with the same name still gets a number', (t) => {
  const r = runCli(t, { first: pdf(DATED), second: pdf(`${DATED} Other`) });
  assert.deepEqual(r.filed, ['2026-01-02 - Acme (2).pdf', '2026-01-02 - Acme.pdf']);
});

test('CLI: unmatched_prefix files are checked for duplicates too', (t) => {
  const dir = workspace(t, { '2026-01-02 - x.pdf': pdf(DATED), 'x.pdf': pdf(DATED, { id: '9' }) });
  writeFileSync(join(dir, 'c.json'), JSON.stringify({ unmatched_prefix: true, duplicates: 'leave' }));
  const log = execFileSync(process.execPath, [CLI, '-c', join(dir, 'c.json'), join(dir, 'x.pdf')], { encoding: 'utf8' });
  assert.match(log, /DUPLICATE\s+x\.pdf/);
  assert.equal(existsSync(join(dir, 'x.pdf')), true);
});
