// js/late-worker.js: a helper worker that comes late is kept for the next try
import test from 'node:test';
import assert from 'node:assert/strict';
import { lateWorker } from '../js/late-worker.js';

function maker() {
  const made = [];
  class W { constructor(url) { this.url = url; made.push(this); } terminate() { this.ended = true; } come() { this.onmessage({ data: { hello: true } }); } fail(message) { this.onerror({ message, preventDefault() {} }); } }
  return { W, made };
}
const ask = (url, ms, W) => { const r = {}; r.p = new Promise((res) => { r.stop = lateWorker(url, ms, (err, w) => res({ err, w }), W); }); return r; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('a worker that answers is handed over', async () => {
  const { W, made } = maker(), a = ask('https://example.com/a.js', 50, W);
  made[0].come();
  assert.equal((await a.p).w, made[0]);
  assert.equal(made[0].url, 'https://example.com/a.js');
});

test('late: said, and the next try takes it', async () => {
  const { W, made } = maker(), u = 'https://example.com/b.js', a = ask(u, 20, W);
  assert.equal((await a.p).err.message, 'no answer');
  assert.ok(!made[0].ended);
  made[0].come(); // (between the tries)
  const b = await ask(u, 20, W).p;
  assert.equal(b.w, made[0]); assert.equal(made.length, 1);
});

test('late, during the next try: taken by it, the new one ended', async () => {
  const { W, made } = maker(), u = 'https://example.com/c.js';
  await ask(u, 20, W).p;
  const b = ask(u, 200, W);
  assert.equal(made[1].url, u + '?r=1');
  made[0].come();
  assert.equal((await b.p).w, made[0]); assert.ok(made[1].ended && !made[0].ended);
});

test('the server back: the new one is taken, the stalled one ended', async () => {
  const { W, made } = maker(), u = 'https://example.com/d.js';
  await ask(u, 20, W).p;
  const b = ask(u, 200, W); made[1].come();
  assert.equal((await b.p).w, made[1]); assert.ok(made[0].ended);
});

test('an old one failing does not fail the new try; its own does, and the next asks anew', async () => {
  const { W, made } = maker(), u = 'https://example.com/e.js';
  await ask(u, 20, W).p;
  const b = ask(u, 200, W); made[0].fail('old'); await wait(5); made[1].fail('404');
  assert.equal((await b.p).err.message, '404');
  const c = ask(u, 200, W); assert.equal(made.length, 3); assert.notEqual(made[2].url, made[1].url); made[2].come();
  assert.equal((await c.p).w, made[2]);
});

test('stopped while it loads: no answer given, the next try waits on the same one', async () => {
  const { W, made } = maker(), u = 'https://example.com/f.js', a = ask(u, 20, W);
  a.stop(); let said = false; a.p.then(() => { said = true; });
  await wait(40); assert.ok(!said);
  const b = ask(u, 200, W); assert.equal(made.length, 1); made[0].come();
  assert.equal((await b.p).w, made[0]);
});

test('three on their way at most, the oldest kept', async () => {
  const { W, made } = maker(), u = 'https://example.com/g.js';
  for (let i = 0; i < 5; i++) await ask(u, 5, W).p;
  assert.equal(made.filter((w) => !w.ended).length, 3); assert.ok(!made[0].ended && !made[4].ended);
  const b = ask(u, 200, W); made[0].come(); assert.equal((await b.p).w, made[0]);
  assert.equal(made.filter((w) => !w.ended).length, 1);
});
