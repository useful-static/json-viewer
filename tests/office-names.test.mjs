// a ZIP told by the names in its own list, not by bytes that look like one: a workbook inside a Word file, or in a plain ZIP
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.WorkerGlobalScope = class {}; globalThis.self = globalThis;
let hear = () => {}; globalThis.postMessage = (m) => { hear(m); };
await import('../js/worker.js?officenames');
let n = 0;
const open = (bytes) => new Promise((ok) => { const id = ++n; hear = (m) => { if (m.id === id) ok(m); }; self.onmessage({ data: { id, cmd: 'load', file: new File([bytes], 'x.bin') } }); });
const u16 = (v) => [v & 255, v >> 8], u32 = (v) => [...u16(v & 65535), ...u16(v >>> 16)];
const zip = (files, comment = '') => { // (stored; its check sums left 0)
  const parts = [], list = []; let at = 0;
  for (const [name, body] of files) { const h = Buffer.from([0x50, 0x4b, 3, 4, ...Array(14).fill(0), ...u32(body.length), ...u32(body.length), ...u16(name.length), 0, 0]); parts.push(h, Buffer.from(name), body); list.push(Buffer.from([0x50, 0x4b, 1, 2, ...Array(16).fill(0), ...u32(body.length), ...u32(body.length), ...u16(name.length), ...Array(12).fill(0), ...u32(at)]), Buffer.from(name)); at += 30 + name.length + body.length; }
  const l = Buffer.concat(list); return Buffer.concat([...parts, l, Buffer.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(l.length), ...u32(at), ...u16(comment.length)]), Buffer.from(comment)]);
};
const X = Buffer.from('<x/>'), CT = ['[Content_Types].xml', X], book = zip([CT, ['xl/workbook.xml', X]]);
test('by the names it lists', async () => {
  for (const [bytes, says] of [
    [book, /an Excel workbook, not JSON — a workbook saved/],
    [zip([CT, ['xl/workbook.xml', X]], 'x'.repeat(60000)), /an Excel workbook/],
    [zip([['xl/workbook.xml', X], CT]), /an Excel workbook/],
    [zip([CT, ['word/document.xml', X], ['word/embeddings/sheet.xlsx', book]]), /a Word document, not JSON$/],
    [zip([CT, ['ppt/presentation.xml', X], ['ppt/embeddings/sheet.xlsx', book]]), /a PowerPoint presentation, not JSON$/],
    [zip([CT, ['word/document.xml', Buffer.from('..xl/..')]]), /a Word document, not JSON$/],
    [zip([['list.xlsx', book]]), /a ZIP archive, not JSON$/],
    [zip([CT, ['xl/workbook.xml', X], ...Array.from({ length: 1500 }, (_, i) => [`customXml/a-rather-long-name-of-a-part-${i}.xml`, X])]), /an Excel workbook/],
    [book.subarray(0, 60), /a ZIP archive, not JSON$/],
    [zip([['mimetype', Buffer.from('application/vnd.oasis.opendocument.presentation')]]), /a presentation \(ODP\), not JSON$/],
  ]) assert.match((await open(bytes)).error || '', says);
});
