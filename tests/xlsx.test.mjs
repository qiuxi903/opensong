import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import { parseWorkbook, rowsToTsv } from '../src/main/xlsx.js';

test('xlsx 解析：中文表头与数字单元格', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['姓名', '班级', '分数'],
    ['张三', '一班', 95],
    ['李四', '二班', 88],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, '成绩');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const parsed = parseWorkbook(buf);
  assert.equal(parsed.sheets.length, 1);
  assert.equal(parsed.sheets[0].name, '成绩');
  assert.equal(parsed.sheets[0].rows.length, 3);
  assert.deepEqual(parsed.sheets[0].rows[0], ['姓名', '班级', '分数']);
  assert.equal(parsed.sheets[0].rows[1][2], '95');
  assert.equal(rowsToTsv(parsed.sheets[0].rows).split('\n')[0], '姓名\t班级\t分数');
});

test('xlsx 解析：多工作表', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['A']]), '一页');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['B']]), '二页');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsed = parseWorkbook(buf);
  assert.equal(parsed.sheets.length, 2);
  assert.equal(parsed.sheets[1].name, '二页');
});
