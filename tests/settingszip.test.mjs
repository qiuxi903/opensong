import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSettingsZip, readSettingsZip } from '../src/main/settings-zip.js';

const sample = {
  page: {
    width: 210, height: 297,
    margin: { top: 25.4, right: 31.8, bottom: 25.4, left: 31.8 },
    lineCount: 30, fontSize: 95, space: 1, lineGap: 0, lineGapOffset: 0,
    baseLine: 75, align: 'center', offsetX: 0, offsetY: 0, rotate: 0,
    chars: ',，.;；', widthAdd: 0.5, tabWidthAdd: 2, spaceWidthAdd: 1,
  },
  image: { mode: 'fill', threshold: 153, linesPerMM: 3, direction: 'h', smooth: 2, scale: 100, fitMode: 'physical', usePotrace: true },
  grid: { cols: 20, rows: 20, gapX: 0, gapY: 2.9, fontScale: 80 },
  axes: { revXY: true, revX: false, revY: true, pos: 'RightUp' },
  fontRandom: {
    on: true, fontSize: [0.9, 1.1], space: [0.9, 1.1], rotate: 2,
    xScale: [1, 1], yScale: [1, 1], y: 0.2, firstPos: 0.3, seed: 3,
  },
  machine: { firmware: 'grbl', penType: 'stepper', feed: 3000, zUp: 0, zDown: 5, zSpeed: 3000 },
};

test('设置包：导出后可再导入', () => {
  const buf = buildSettingsZip(sample);
  assert.ok(buf.length > 100);
  const back = readSettingsZip(buf);
  assert.equal(back.page.width, 210);
  assert.equal(back.page.lineCount, 30);
  assert.deepEqual(back.page.margin, { top: 25.4, right: 31.8, bottom: 25.4, left: 31.8 });
  assert.equal(back.page.align, 'center');
  assert.equal(back.page.chars, ',，.;；');
  assert.equal(back.image.linesPerMM, 3);
  assert.equal(back.axes.revXY, true);
  assert.equal(back.axes.pos, 'RightUp');
  assert.deepEqual(back.fontRandom.fontSize, [0.9, 1.1]);
  assert.equal(back.machine.penType, 'stepper');
});
