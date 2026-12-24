import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

// Runs the CLI on one file; `during` can change the file while it runs.
async function run(t, contents, during = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pdfnamer-download-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'config.json');
  const file = join(dir, NAME);
  writeFileSync(config, JSON.stringify({
    output_path: '{date} - {company}[ - {doctype}]',
    rename_in_place: true,
    companies: [{ name: 'Acme', filename_patterns: ['Acme Statement*'], date_labels: ['Nov 1 to'], subjects: [{ match: 'Statement', alias: 'Statement' }] }],
  }));
  writeFileSync(file, contents);
  const child = spawn(process.execPath, [CLI, '-c', config, file]);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const closed = new Promise((r) => child.on('close', r));
  await during(file);
  await closed;
  return { out, files: readdirSync(dir).filter((f) => f.endsWith('.pdf')) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a complete PDF is named from its text', async (t) => {
  const { files } = await run(t, WHOLE);
  assert.deepEqual(files, [FILED]);
});

for (const [label, contents] of [['half-written', WHOLE.slice(0, 300)], ['empty', '']]) {
  test(`a file that stays ${label} is left alone, not named from its filename`, async (t) => {
    const { out, files } = await run(t, contents);
    assert.match(out, /^UNREADABLE Acme Statement/m);
    assert.match(out, /0 renamed, 0 unchanged, 1 skipped/);
    assert.deepEqual(files, [NAME]);
  });
}

test('a download still being written is named once it finishes', async (t) => {
  const { files } = await run(t, WHOLE.slice(0, 200), async (file) => {
    for (let at = 200; at < WHOLE.length; at += 200) {
      await sleep(900);
      appendFileSync(file, WHOLE.slice(at, at + 200));
    }
  });
  assert.deepEqual(files, [FILED]);
});

test('a file that disappears while downloading does not stop the run', async (t) => {
  const { out } = await run(t, '', async (file) => { await sleep(1000); if (existsSync(file)) rmSync(file); });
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
