import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findDuplicate, setAsideDuplicate } from '../dist/duplicates.js';

const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const BODY = 'Acme Power statement for service at the usual address, thank you for your business.';

// Minimal one-page PDF. `id` changes the bytes without changing the page. The rest
// adds to it: `draw` page content, `page`/`catalog`/`resources`/`fonts` dictionary entries, and
// `objs` extra objects, numbered from 6. Object 6 is available to `draw` as /Im1.
function pdf(text, { id = '0', draw = '', page = '', catalog = '', resources = '', fonts = '', objs: extra = [] } = {}) {
  const content = `BT /F1 6 Tf 20 700 Td (${text}) Tj ET ${draw}`;
  const objs = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ${page} /Resources << ${resources} /Font << /F1 5 0 R ${fonts} >> /XObject << /Im1 6 0 R >> >> >>`,
    stream('', content),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...extra,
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

const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
const PAINT = 'q 100 0 0 100 0 0 cm /Im1 Do Q';
const IMAGE = '/Type /XObject /Subtype /Image /Height 1';

// Each takes the content to vary and returns pdf() options.
const gray = (pixel) => ({ draw: PAINT, objs: [stream(`${IMAGE} /Width 1 /ColorSpace /DeviceGray /BitsPerComponent 8`, pixel)] });
const mask = (bits) => ({ draw: PAINT, objs: [stream(`${IMAGE} /Width 8 /ImageMask true /BitsPerComponent 1`, bits)] });
const fax = (hex) => ({
  draw: PAINT,
  objs: [stream(`${IMAGE} /Width 8 /ImageMask true /BitsPerComponent 1 /Filter [/ASCIIHexDecode /CCITTFaxDecode] /DecodeParms [null << /K -1 /Columns 8 /Rows 1 >>]`, hex)],
});
const layer = (state) => ({
  draw: '/OC /L BDC 20 20 m 90 60 l S EMC',
  resources: '/Properties << /L 6 0 R >>',
  catalog: `/OCProperties << /OCGs [6 0 R] /D << /${state} [6 0 R] >> >>`,
  objs: ['<< /Type /OCG /Name (Paid) >>'],
});
const annot = (dict) => ({ page: '/Annots [6 0 R]', objs: [`<< /Type /Annot /Rect [0 0 100 20] ${dict} >>`] });
const field = (value) => ({ ...annot(`/Subtype /Widget /FT /Tx /T (f) /V (${value})`), catalog: '/AcroForm << /Fields [6 0 R] >>' });
const type3 = (glyph) => ({
  draw: 'BT /F2 12 Tf 20 500 Td (a) Tj ET',
  fonts: '/F2 6 0 R',
  objs: [
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [.001 0 0 .001 0 0] /CharProcs << /g 7 0 R >> /Encoding << /Differences [97 /g] >> /FirstChar 97 /LastChar 97 /Widths [1000] >>',
    stream('', `1000 0 0 0 1000 1000 d1 ${glyph} f`),
  ],
});
const japanese = (hex) => ({
  draw: `BT /F2 12 Tf 20 500 Td <${hex}> Tj ET`,
  fonts: '/F2 6 0 R',
  objs: [
    '<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [7 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 8 0 R >>',
    '<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>',
  ],
});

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

// [what differs, one version, the other]
const VISIBLY_DIFFERENT = [
  ['a scanned image', gray('A'), gray('B')],
  ['a stencil-mask image', mask('A'), mask('B')],
  ['a fax-encoded image', fax('800800'), fax('26A2002002')],
  ['whether a layer is shown', layer('ON'), layer('OFF')],
  ['a drawn signature', {}, { draw: '20 20 m 90 60 l S' }],
  ['a line position', { draw: '20 20 m 90 60 l S' }, { draw: '20 20 m 90 61 l S' }],
  ['a checkbox position', { draw: 'BT /F1 6 Tf 20 500 Td (X) Tj ET' }, { draw: 'BT /F1 6 Tf 20 480 Td (X) Tj ET' }],
  ['a filled-in form field', field('Ann'), field('Bob')],
  ['an ink annotation', {}, annot('/Subtype /Ink /InkList [[10 10 50 15]] /C [0 0 0]')],
  ['a text annotation', annot('/Subtype /FreeText /Contents (100) /DA (/Helv 9 Tf 0 g)'), annot('/Subtype /FreeText /Contents (999) /DA (/Helv 9 Tf 0 g)')],
  ['a comment', annot('/Subtype /Text /Contents (yes)'), annot('/Subtype /Text /Contents (no)')],
  ['the shape of a Type 3 glyph', type3('0 0 500 500 re'), type3('0 0 500 900 re')],
  ['text in an unembedded Japanese font', japanese('30423044'), japanese('30463048')],
];

for (const [what, one, other] of VISIBLY_DIFFERENT) {
  test(`documents that differ only in ${what} are not duplicates`, async (t) => {
    const dir = workspace(t, { 'new.pdf': pdf(BODY, one), 'Bill.pdf': pdf(BODY, other) });
    assert.equal(await find(dir), null);
  });
}

for (const [what, options] of [
  ['images', gray('A')],
  ['stencil masks', mask('A')],
  ['fax-encoded images', fax('800800')],
  ['layers', layer('ON')],
  ['drawings', { draw: '20 20 m 90 60 l S' }],
  ['form fields', field('Ann')],
  ['Type 3 fonts', type3('0 0 500 500 re')],
]) {
  test(`regenerated documents with matching ${what} are duplicates`, async (t) => {
    const dir = workspace(t, { 'new.pdf': pdf(BODY, { ...options, id: '1' }), 'Bill.pdf': pdf(BODY, { ...options, id: '2' }) });
    assert.equal(await find(dir), join(dir, 'Bill.pdf'));
  });
}

for (const [what, options] of [
  ['attachments', (n) => ({ catalog: '/Names << /EmbeddedFiles << /Names [(a) 6 0 R] >> >>', objs: ['<< /Type /Filespec /F (a.txt) /EF << /F 7 0 R >> >>', stream('/Type /EmbeddedFile', n)] })],
  ['a file attached to a page', (n) => ({ page: '/Annots [6 0 R]', objs: ['<< /Type /Annot /Subtype /FileAttachment /Rect [0 0 20 20] /FS 7 0 R >>', '<< /Type /Filespec /F (a.txt) /EF << /F 8 0 R >> >>', stream('/Type /EmbeddedFile', n)] })],
  ['an unflagged digital signature', (n) => ({ ...annot(`/Subtype /Widget /FT /Sig /T (s) /V << /Type /Sig /Name (${n}) >>`), catalog: '/AcroForm << /Fields [6 0 R] >>' })],
  ['XFA form data', (n) => ({ catalog: '/AcroForm << /Fields [] /XFA 6 0 R >>', objs: [stream('', `<a>${n}</a>`)] })],
  ['a digital signature', (n) => ({ ...annot(`/Subtype /Widget /FT /Sig /T (s) /V << /Type /Sig /Name (${n}) >>`), catalog: '/AcroForm << /SigFlags 3 /Fields [6 0 R] >>' })],
  ['an undecodable image', (n) => ({ draw: PAINT, objs: [stream(`${IMAGE} /Width 8 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode`, `corrupt image data ${n}`)] })],
]) {
  test(`documents with ${what} are only duplicates when the bytes match`, async (t) => {
    const dir = workspace(t, { 'new.pdf': pdf(BODY, options('1')), 'Bill.pdf': pdf(BODY, options('2')) });
    assert.equal(await find(dir), null);
  });
}

test('an empty page is not enough to call two files duplicates', async (t) => {
  const dir = workspace(t, { 'new.pdf': pdf('', { id: '1' }), 'Bill.pdf': pdf('', { id: '2' }) });
  assert.equal(await find(dir), null);
});

const asRoot = process.getuid?.() === 0;

test('an unreadable source has no duplicates', { skip: asRoot }, async (t) => {
  const dir = workspace(t, { 'new.pdf': 'scan', 'Bill.pdf': 'scan' });
  chmodSync(join(dir, 'new.pdf'), 0);
  assert.equal(await find(dir), null);
});

test('an unlistable target folder has no duplicates', { skip: asRoot }, async (t) => {
  const dir = workspace(t, { 'new.pdf': 'scan' });
  mkdirSync(join(dir, 'out'));
  chmodSync(join(dir, 'out'), 0o300);
  try {
    assert.equal(await findDuplicate(join(dir, 'new.pdf'), join(dir, 'out'), 'Bill'), null);
  } finally {
    chmodSync(join(dir, 'out'), 0o700); // so cleanup can remove it
  }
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

// Records commands; `fail` names the ones that throw.
function runner(...fail) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, args]);
    if (fail.some((f) => cmd.endsWith(f))) throw new Error('no');
  };
  return { calls, run };
}
const names = (dir) => readdirSync(dir).sort();

test('setAsideDuplicate trashes the new file, then notifies with the kept name', (t) => {
  const dir = workspace(t, { 'new.pdf': 'x' });
  const { calls, run } = runner();
  assert.equal(setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill "x".pdf', run, 'darwin'), 'moved to Trash');
  assert.deepEqual(calls[0], ['/usr/bin/trash', ['-s', join(dir, 'new.pdf')]]);
  assert.equal(calls[1][0], '/usr/bin/osascript');
  assert.deepEqual(calls[1][1].slice(-2), ['Duplicate moved to Trash', 'Already have Bill "x"']);
  assert.deepEqual(names(dir), ['new.pdf']); // the fake runner moved nothing, and nor did the fallback
});

test('setAsideDuplicate uses a Duplicates folder when the Trash refuses, and still notifies', (t) => {
  const dir = workspace(t, { 'new.pdf': 'x' });
  const { calls, run } = runner('trash');
  const target = join(dir, 'Duplicates', 'new.pdf');
  assert.equal(setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill.pdf', run, 'darwin'), `moved to ${target}`);
  assert.deepEqual(names(dir), ['Duplicates']);
  assert.deepEqual(names(join(dir, 'Duplicates')), ['new.pdf']);
  assert.deepEqual(calls[1][1].slice(-2), ['Duplicate moved to Duplicates folder', 'Already have Bill']);
});

test('setAsideDuplicate never overwrites a file in the Duplicates folder', (t) => {
  const dir = workspace(t, { 'new.pdf': 'newer' });
  mkdirSync(join(dir, 'Duplicates'));
  writeFileSync(join(dir, 'Duplicates', 'new.pdf'), 'older');
  setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill.pdf', runner('trash').run, 'darwin');
  assert.deepEqual(names(join(dir, 'Duplicates')), ['new (2).pdf', 'new.pdf']);
  assert.equal(readFileSync(join(dir, 'Duplicates', 'new.pdf'), 'utf8'), 'older');
});

test('setAsideDuplicate uses the Duplicates folder without running anything off macOS', (t) => {
  const dir = workspace(t, { 'new.pdf': 'x' });
  const { calls, run } = runner();
  setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill.pdf', run, 'linux');
  assert.deepEqual(names(join(dir, 'Duplicates')), ['new.pdf']);
  assert.equal(calls.length, 0);
});

test('setAsideDuplicate leaves the file, without notifying, when it cannot be moved at all', (t) => {
  const dir = workspace(t, { 'new.pdf': 'x', Duplicates: 'a file, not a folder' });
  const { calls, run } = runner('trash');
  assert.equal(setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill.pdf', run, 'darwin'), 'left in place');
  assert.deepEqual(names(dir), ['Duplicates', 'new.pdf']);
  assert.equal(calls.length, 1);
});

test('setAsideDuplicate still succeeds when only the notification fails', (t) => {
  const dir = workspace(t, { 'new.pdf': 'x' });
  assert.equal(setAsideDuplicate(join(dir, 'new.pdf'), '/f/Bill.pdf', runner('osascript').run, 'darwin'), 'moved to Trash');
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
