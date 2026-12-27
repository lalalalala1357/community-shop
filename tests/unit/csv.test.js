import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell } from '../../js/services/csv-core.js';
test('CSV escapes quotes and neutralizes untrusted spreadsheet formulas', () => {
  assert.equal(csvCell('a"b'), '"a""b"');
  for (const value of ['=1+1', '+123', '-1+2', '@SUM(A1)', '\t=1', '  =1', '\n=1']) assert.ok(csvCell(value).startsWith('"\''));
  assert.equal(csvCell('ordinary text'), '"ordinary text"');
  assert.equal(csvCell(13), '"13"');
});
