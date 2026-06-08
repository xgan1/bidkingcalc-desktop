import { describe, expect, it } from 'vitest';
import { AHMED_REGRESSION_EXPECTED, AHMED_REGRESSION_INPUT } from './ahmed-regression.fixture';
import { estimateGame, getPossibleCounts } from './calculators';

describe('石油王回归用例（AHMED_REGRESSION）', () => {
  it('与 fixture 快照一致', () => {
    const r = estimateGame(AHMED_REGRESSION_INPUT);
    const e = AHMED_REGRESSION_EXPECTED;

    expect(r.wgCount).toBe(e.wgCount);
    expect(r.remain).toBe(e.remain);
    expect(r.gridSlotInferenceActive).toBe(e.gridSlotInferenceActive);
    expect(r.orangeList).toEqual([...e.orangeList]);
    expect(r.purpleList).toEqual([...e.purpleList]);
    expect(r.redList).toEqual([...e.redList]);
    expect(r.expectedValue).toBe(e.expectedValue);
    expect(r.expectedGridValue).toBe(e.expectedGridValue);
    expect(r.minValue).toBe(e.minValue);
    expect(r.maxValue).toBe(e.maxValue);

    expect(r.expectedCombo).toMatchObject(e.expectedCombo);
    expect(r.expectedGridCombo).toMatchObject(e.expectedGridCombo);
    expect(r.gridMinCombo).toMatchObject(e.gridMinCombo);
    expect(r.gridMaxCombo).toMatchObject(e.gridMaxCombo);
  });

  it('白绿确定数量优先于 wgSlots/wgAvg 反推', () => {
    const r = estimateGame({
      totalItems: 20,
      blueCount: 3,
      wgSlots: 13,
      wgAvg: 1.62,
      wgFixedCount: 10,
      orangeFixedCount: 3,
      purpleFixedCount: 2,
    });
    expect(r.wgCount).toBe(10);
    expect(r.remain).toBe(7);
    expect(r.redList).toEqual([2]);
  });

  it('石油王平均价值同时兼容四舍五入和截断反推', () => {
    expect(getPossibleCounts(9.02, 'round', 40, '9.02')).not.toContain(34);
    expect(getPossibleCounts(9.02, 'truncate', 40, '9.02')).toContain(34);
    const truncateOnly = estimateGame({
      totalItems: 34,
      blueCount: 0,
      wgFixedCount: 0,
      orangeAvgValue: 9.02,
      orangeAvgValueStr: '9.02',
      purpleFixedCount: 0,
    });
    expect(truncateOnly.orangeList).toContain(34);

    expect(getPossibleCounts(9.03, 'round', 40, '9.03')).toContain(34);
    const roundOnly = estimateGame({
      totalItems: 34,
      blueCount: 0,
      wgFixedCount: 0,
      orangeAvgValue: 9.03,
      orangeAvgValueStr: '9.03',
      purpleFixedCount: 0,
    });
    expect(roundOnly.orangeList).toContain(34);
  });

  it('未填白绿总占位时可用颜色约束反推出白绿并继续算红色', () => {
    const r = estimateGame({
      totalItems: 44,
      blueCount: 18,
      wgAvg: 1.7,
      wgAvgStr: '1.7',
      orangeAvg: 2.28,
      orangeAvgStr: '2.28',
      orangeTotalSlots: 16,
      purpleAvg: 2.5,
      purpleAvgStr: '2.5',
      purpleAvgValue: 6276.66,
      purpleAvgValueStr: '6276.66',
    });

    expect(r.wgCount).toBe(10);
    expect(r.remain).toBe(16);
    expect(r.orangeList).toEqual([7]);
    expect(r.purpleList).toEqual([6]);
    expect(r.redList).toEqual([3]);
    expect(r.expectedCombo).toMatchObject({ red: 3, orange: 7, purple: 6 });
  });

  it('未填白绿总占位但有白绿确定数量时仍可推红色总格数', () => {
    const r = estimateGame({
      totalItems: 48,
      wgAvg: 1.9,
      wgAvgStr: '1.90',
      wgFixedCount: 11,
      orangeAvg: 3.33,
      orangeAvgStr: '3.33',
      orangeTotalSlots: 20,
      blueCount: 18,
      purpleAvg: 2.1,
      purpleAvgStr: '2.1',
      collectionAvgGridSlots: 2.6,
      collectionAvgGridSlotsStr: '2.60',
      blueCollectionAvgGridSlots: 3.11,
      blueCollectionAvgGridSlotsStr: '3.11',
    });

    expect(r.redList).toEqual([3]);
    expect(r.gridSlotInferenceActive).toBe(true);
    expect(r.expectedGridCombo).toMatchObject({ redGridSlots: 7, orangeGridSlots: 20 });
    expect(r.expectedGridValue).toBe(550000);
  });

  it('未填白绿总占位和确定数量但白绿数量唯一时仍可推红色总格数', () => {
    const r = estimateGame({
      totalItems: 25,
      wgAvg: 2.28,
      wgAvgStr: '2.28',
      orangeAvg: 0,
      orangeAvgStr: '0',
      blueCount: 11,
      purpleAvg: 1.5,
      purpleAvgStr: '1.5',
      purpleTotalSlots: 9,
      collectionAvgGridSlots: 2.44,
      collectionAvgGridSlotsStr: '2.44',
      blueCollectionAvgGridSlots: 3.09,
      blueCollectionAvgGridSlotsStr: '3.09',
    });

    expect(r.wgCount).toBe(7);
    expect(r.redList).toEqual([1]);
    expect(r.gridSlotInferenceActive).toBe(true);
    expect(r.expectedGridCombo).toMatchObject({ redGridSlots: 2, orangeGridSlots: 0 });
    expect(r.expectedGridValue).toBe(100000);
  });
});
