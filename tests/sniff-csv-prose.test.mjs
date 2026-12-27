// Prose and .env lists are no tables (js/csv-import.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv, looksLikeCsvLoosely } from '../js/csv-import.js';

test('two lines of prose with a comma each, a .env of lists: no table; short tables stay', () => {
  for (const s of ['We met on Monday, and it was fine.\nThen we left, and it rained.\n', 'HOSTS=a,b\nPORTS=1,2\n', 'export A=1,2\nexport B=3,4\n']) { assert.equal(looksLikeCsv(s), false, s); assert.equal(looksLikeCsvLoosely(s), false, s); }
  for (const s of ['name, city\nAnn, Oslo\n', 'Nr, Bez.\n1, Rad\n', 'id,note\n1,It was fine.\n', 'a=b,c\n1,2\n', 'Name, Avg. temp.\nA, 1\nB, 2\nC, 3\n', 'q,a\nWhat is it?,A thing.\n', 'name, What was it?\nAnn, Too long.\n']) assert.equal(looksLikeCsv(s), true, s);
});

test('a two-line table whose last header ends in a point is one', () => {
  for (const s of ['City, Avg. temp. max.\nOslo, 5\n', 'Name, Company Inc.\nAnn, Acme\n']) assert.equal(looksLikeCsv(s), true, s);
});

test('two lines of prose, a capital after the comma', () => { for (const s of ['Dear Ann, I hope you are well.\nBest wishes, Bo\n', 'Wir trafen uns am Montag, Anna war dabei.\nDann gingen wir, Bo blieb.\n']) assert.equal(looksLikeCsv(s), false, s); });

test('two-line tables under a header that reads as a sentence', () => { for (const s of ['Name, Rating out of 5 max.\nAnn, 4\n', 'Nr, Preis in EUR inkl. MwSt.\n1, 20\n']) assert.equal(looksLikeCsv(s), true, s); });

test('a two-line letter is no table', () => { for (const s of ['Dear Ann, I will be there at noon.\nThanks, Bob', 'Dear Ann, I will be there at noon.\nRegards, Bo Li\n']) assert.equal(looksLikeCsv(s), false, s); });

test('a two-line table whose header ends in a point', () => { for (const s of ['Name, Place of birth approx.\nAnn, Oslo\n', 'Item, Price in USD incl. tax.\nTea, $5\n']) assert.equal(looksLikeCsv(s), true, s); });

test('a two-line table with a column named as a greeting', () => { assert.equal(looksLikeCsv('Dag, Omzet in EUR incl. btw.\nmaandag, Jan\n'), true); assert.equal(looksLikeCsv('Beste Jan, Ik ben er morgen om negen.\nGroeten, Piet\n'), false); });
