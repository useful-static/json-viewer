// a workbook or a document opened by mistake: named as what its owner knows it as
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.WorkerGlobalScope = class {}; globalThis.self = globalThis;
let hear = () => {}; globalThis.postMessage = (m) => { hear(m); };
await import('../js/worker.js?office');
let n = 0;
const open = (bytes, name) => new Promise((ok) => { const id = ++n; hear = (m) => { if (m.id === id) ok(m); }; self.onmessage({ data: { id, cmd: 'load', file: new File([bytes], name) } }); });
const zip = (names, fill = 0) => Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(26), Buffer.from(names[0]), Buffer.alloc(fill, 0x91), ...names.map((x) => Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.alloc(42), Buffer.from(x)]))]);
const CT = '[Content_Types].xml';
test('what the file is, and what helps', async () => {
  for (const [bytes, says] of [
    [zip([CT, 'xl/workbook.xml'], 200000), /it looks like an Excel workbook, not JSON — a workbook saved as CSV/],
    [zip([CT, 'word/document.xml', 'word/media/x.png'], 200000), /it looks like a Word document, not JSON$/],
    [zip([CT, 'ppt/presentation.xml']), /a PowerPoint presentation, not JSON$/],
    [zip(['mimetypeapplication/vnd.oasis.opendocument.spreadsheet', 'content.xml']), /a spreadsheet \(ODS\), not JSON — a workbook/],
    [zip(['a.json', 'xl/notes.txt']), /it looks like a ZIP archive, not JSON$/],
    [Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600, 7)]), /an Excel, Word or Outlook file, an old one or one with a password, not JSON — a workbook/],
  ]) assert.match((await open(bytes, 'x.bin')).error || '', says);
});
