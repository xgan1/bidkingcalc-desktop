import { describe, expect, it } from 'vitest';
import { getPossibleCounts } from './calculators';

describe('getPossibleCounts', () => {
  it('3.30 两位小数：排除会显示成 3.3 的整十件数', () => {
    const counts = getPossibleCounts(3.3, 'truncate', 40, '3.30');
    expect(counts).not.toContain(10);
    expect(counts).not.toContain(20);
    expect(counts).toContain(13);
  });

  it('3.3 一位小数：仍可有 10、20', () => {
    const counts = getPossibleCounts(3.3, 'truncate', 40, '3.3');
    expect(counts).toContain(10);
    expect(counts).toContain(20);
  });

  it('0.90 两位小数：排除 10（局内会显示 0.9）', () => {
    const counts = getPossibleCounts(0.9, 'truncate', 40, '0.90');
    expect(counts).not.toContain(10);
  });

  it('6.25 无尾随 0：不因两位小数误伤 4 件', () => {
    const counts = getPossibleCounts(6.25, 'truncate', 40, '6.25');
    expect(counts).toContain(4);
  });
});
