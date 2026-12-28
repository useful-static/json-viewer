// a log's date with slashes, a comma before its milliseconds, then a dash, a bracket or a level in any letters: no table, as with dashes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv } from '../js/csv-import.js';

test('one date form before the milliseconds', () => {
  for (const d of ['2024-01-05', '2024/01/05']) {
    for (const m of [' - app - INFO - start', ' [main] start', ' info start', ' app.db WARN slow']) { const t = `${d} 10:00:00,123${m}\n${d} 10:00:01,456${m}\n`; assert.equal(looksLikeCsv(t), false, t); }
    for (const m of [',250 EUR', ',123 Main St', ',5']) { const t = `${d} 10:00:00${m}\n${d} 10:00:01${m}\n`; assert.equal(looksLikeCsv(t), true, t); }
  }
});
