import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const NAME = 'Acme Statement - November 2026.pdf';
const FILED = '2026-11-30 - Acme - Statement.pdf';

// One-page PDF. The page content comes last, so a cut-off copy has no text.
function pdf(text, trailer = '') {
  const content = `BT /F1 12 Tf 20 700 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
}
const WHOLE = pdf('Acme Statement Nov 1 to Nov 30, 2026');

// A folder holding `files` (name to contents). `age` backdates them, in seconds.
function folder(t, files, age = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'pdfnamer-download-'));
  t.after(() => { chmodSync(dir, 0o755); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    output_path: '{date} - {company}[ - {doctype}]',
    rename_in_place: true,
    companies: [{ name: 'Acme', filename_patterns: ['Acme Statement*'], date_labels: ['Nov 1 to'], subjects: [{ match: 'Statement', alias: 'Statement' }] }],
  }));
  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(join(dir, name), contents);
    const at = Date.now() / 1000 - age;
    utimesSync(join(dir, name), at, at);
  }
  return dir;
}

function start(dir) {
  const child = spawn(process.execPath, [CLI, '-c', join(dir, 'config.json'), dir]);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((r) => child.on('close', (code) => r({
    code, out, files: readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort(),
  })));
}

// Runs the CLI on one file; `during` can change the file while it runs.
async function run(t, contents, { age = 0, during = () => {} } = {}) {
  const dir = folder(t, { [NAME]: contents }, age);
  const result = start(dir);
  await during(join(dir, NAME));
  return result;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Together, because most of the time is spent waiting.
describe('unfinished downloads', { concurrency: true }, () => {
  test('a complete PDF is named from its text', async (t) => {
    const { files } = await run(t, WHOLE);
    assert.deepEqual(files, [FILED]);
  });

  for (const [label, contents, age] of [
    ['half-written', WHOLE.slice(0, 300), 60],
    ['empty', '', 60],
    ['half-written, last changed a moment ago', WHOLE.slice(0, 300), 28],
  ]) {
    test(`a file that stays ${label} is left alone, not named from its filename`, async (t) => {
      const { out, files } = await run(t, contents, { age });
      assert.match(out, /^UNREADABLE Acme Statement/m);
      assert.match(out, /0 renamed, 0 unchanged, 1 skipped/);
      assert.deepEqual(files, [NAME]);
    });
  }

  test('a cut-off fast-web-view PDF is left alone, even after an end marker', async (t) => {
    const { files } = await run(t, `%PDF-1.4\n1 0 obj\n<< /Linearized 1 /L ${WHOLE.length + 500} >>\nendobj\n` + WHOLE.slice(9), { age: 60 });
    assert.deepEqual(files, [NAME]);
  });

  test('a PDF without an end marker can use a date under its company\'s own label', async (t) => {
    const { files } = await run(t, pdf(`Acme Statement ${`) Tj 0 -12 Td (${'x'.repeat(60)}`.repeat(40)} Nov 1 to Nov 30, 2026`).replace('%%EOF', ''), { age: 60 });
    assert.deepEqual(files, [FILED]);
  });

  test('a fast-web-view PDF missing only its last newline is still named', async (t) => {
    const { files } = await run(t, `%PDF-1.4\n1 0 obj\n<< /Linearized 1 /L 99999 >>\nendobj\n${WHOLE.slice(9)}`.replace('99999', (m) => String(WHOLE.length + 44).padStart(5, '0')).trimEnd(), { age: 60 });
    assert.deepEqual(files, [FILED]);
  });

  test('a PDF without an end marker is named only from a date in its text', async (t) => {
    const dir = folder(t, { 'Acme Statement - A.pdf': WHOLE.replace('%%EOF', ''), [NAME]: pdf('').replace('%%EOF', '') }, 60);
    const { files } = await start(dir);
    assert.deepEqual(files, [FILED, NAME]);
  });

  test('a revision that is still arriving is not named from the one before it', async (t) => {
    const { files } = await run(t, pdf('Acme Statement Nov 1 to Jan 5, 2020'), {
      during: async (file) => { await sleep(1000); writeFileSync(file, WHOLE); },
    });
    assert.deepEqual(files, [FILED]);
  });

  test('a download that pauses is still named once it finishes', async (t) => {
    const { files } = await run(t, WHOLE.slice(0, 300), {
      during: async (file) => { await sleep(4500); appendFileSync(file, WHOLE.slice(300)); },
    });
    assert.deepEqual(files, [FILED]);
  });

  test('a slow download does not hold up a finished one', async (t) => {
    const other = pdf('Acme Statement Nov 1 to Nov 30, 2026, second account');
    const dir = folder(t, { 'Acme Statement - A.pdf': other.slice(0, 300), 'Acme Statement - B.pdf': WHOLE });
    const result = start(dir);
    // A would be given up on after 30 seconds, so B has to be filed well before that.
    for (let i = 0; i < 100 && !existsSync(join(dir, FILED)); i++) await sleep(200);
    assert.ok(existsSync(join(dir, FILED)), 'B is filed while A is unfinished');
    appendFileSync(join(dir, 'Acme Statement - A.pdf'), other.slice(300));
    assert.deepEqual((await result).files, [FILED.replace('.pdf', ' (2).pdf'), FILED]);
  });

  test('a file that cannot be moved is reported and does not stop the run', async (t) => {
    const dir = folder(t, { 'Acme Statement - A.pdf': WHOLE, 'Acme Statement - B.pdf': WHOLE }, 60);
    chmodSync(dir, 0o555);
    const { code, out } = await start(dir);
    assert.equal(code, 0);
    assert.equal(out.match(/^FAILED /gm)?.length, 2);
    assert.match(out, /0 renamed, 0 unchanged, 2 skipped/);
  });

  test('a complete PDF that cannot be opened still uses the date in its filename', async (t) => {
    const { files } = await run(t, '%PDF-1.4\nnot really\n%%EOF\n', { age: 60 });
    assert.deepEqual(files, ['2026-11-01 - Acme.pdf']);
  });

  test('a download still being written is named once it finishes', async (t) => {
    const { files } = await run(t, WHOLE.slice(0, 200), { during: async (file) => {
      for (let at = 200; at < WHOLE.length; at += 200) {
        await sleep(900);
        appendFileSync(file, WHOLE.slice(at, at + 200));
      }
    } });
    assert.deepEqual(files, [FILED]);
  });

  test('a file that disappears while downloading does not stop the run', async (t) => {
    const { out } = await run(t, '', { during: async (file) => { await sleep(6000); rmSync(file); } });
    assert.match(out, /1 skipped/);
  });

  test('a readable PDF without text still uses the date in its filename', async (t) => {
    const { files } = await run(t, pdf(''));
    assert.deepEqual(files, ['2026-11-01 - Acme.pdf']);
  });

  test('a password-protected PDF still uses the date in its filename', async (t) => {
    const hex = 'ab'.repeat(32);
    const { files } = await run(t, pdf('x', `/ID [<${'00'.repeat(16)}> <${'00'.repeat(16)}>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${hex}> /U <${hex}> >>`));
    assert.deepEqual(files, ['2026-11-01 - Acme.pdf']);
  });
});
