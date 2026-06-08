import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mergeIntelPatches, parseGameIntelDetailed, parseGameIntelText } from './parse-game-intel';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');

describe('parseGameIntelText', () => {
  it('第三回合一屏情报（fixture）', () => {
    const text = readFileSync(join(fixtureDir, 'round3-full.txt'), 'utf8');
    const p = parseGameIntelText(text);
    expect(p.totalItems).toBe('40');
    expect(p.wgAvg).toBe('1.57');
    expect(p.orangeAvg).toBe('2.75');
    expect(p.blueCount).toBe('14');
    expect(p.purpleAvg).toBe('3.12');
    expect(p.wgSlots).toBe('22');
    expect(p.purpleAvgValue).toBeUndefined();
  });

  it('随机 N 件平均价值默认忽略', () => {
    const { patch } = parseGameIntelDetailed('随机选择的9件藏品平均价值约为9465.22');
    expect(patch.purpleAvgValue).toBeUndefined();
  });

  it('多次 merge 与单次全量等价', () => {
    const full = parseGameIntelText(readFileSync(join(fixtureDir, 'round3-full.txt'), 'utf8'));
    const step = mergeIntelPatches(
      {},
      parseGameIntelText('本次竞拍的总藏品数量为40件'),
    );
    const step2 = mergeIntelPatches(
      step,
      parseGameIntelText('蓝色品质藏品的总数量为14'),
    );
    expect(step2.totalItems).toBe('40');
    expect(step2.blueCount).toBe('14');
    expect(full.totalItems).toBe(step2.totalItems);
  });

  it('Tesseract 逐字空格 + 检色误字（用户样例）', () => {
    const text = readFileSync(join(fixtureDir, 'ocr-spaced-noisy.txt'), 'utf8');
    const p = parseGameIntelText(text);
    expect(p.totalItems).toBe('40');
    expect(p.wgAvg).toBe('1.57');
    expect(p.orangeAvg).toBe('2.75');
    expect(p.blueCount).toBe('14');
    expect(p.purpleAvg).toBe('3.12');
    expect(p.wgSlots).toBe('22');
    expect(p.purpleAvgValue).toBeUndefined();
  });

  it('OCR 噪声（格→恪、冒号、空格）仍能匹配', () => {
    const noisy = `
      本次竞拍的总藏品数量为40件
      所有白色和绿色品质藏品平均占位约 1.57 恪
      本次竞拍橙色品质藏品平均格数约为 2.75 恪
      蓝色品质藏品的总数量:14
      本次竞拍紫色品质藏品平均格数约为 3.12 恪
      所有白色和绿色品质藏品总占位数为 22 恪
    `;
    const p = parseGameIntelText(noisy);
    expect(p.totalItems).toBe('40');
    expect(p.wgAvg).toBe('1.57');
    expect(p.orangeAvg).toBe('2.75');
    expect(p.blueCount).toBe('14');
    expect(p.purpleAvg).toBe('3.12');
    expect(p.wgSlots).toBe('22');
    expect(p.purpleAvgValue).toBeUndefined();
  });

  it('可识别蓝色平均格数与所有藏品总格数', () => {
    const text = `
      全艾哈迈德情报汇聚本次竞拍蓝色品质藏品平均格数约为1.63格
      总仓储空间总仓储空间所有藏品的总格数为8格
    `;
    const p = parseGameIntelText(text);
    expect(p.blueCollectionAvgGrid).toBe('1.63');
    expect(p.collectionTotalGridSlots).toBe('8');
  });

  it('可识别每件藏品平均占用的格子数量（总藏品平均格数）', () => {
    const p = parseGameIntelText('每件藏品平均占用的格子数量约为2.59格');
    expect(p.collectionAvgGrid).toBe('2.59');
  });

  it('可识别紫色品质藏品平均占用的格子数量', () => {
    const p = parseGameIntelText(`
      设计师居所:竞拍信息
      紫色品质藏品平均占用的格子数量约为3.14格
      艾哈迈德:情报汇聚
      本次竞拍的总藏品数量为24件
      普品均格:普品均格
      所有白色和绿色品质藏品平均占位约1.44格
      艾哈迈德:情报汇聚
      本次竞拍橙色品质藏品平均格数约为6格
      良品存量:良品存量
      蓝色品质藏品的总数量为5
    `);
    expect(p.purpleAvg).toBe('3.14');
    expect(p.totalItems).toBe('24');
    expect(p.wgAvg).toBe('1.44');
    expect(p.orangeAvg).toBe('6');
    expect(p.blueCount).toBe('5');
  });

  it('总格数 8B 误识别时仍还原为 88', () => {
    const p = parseGameIntelText('所有藏品的总格数为8B格');
    expect(p.collectionTotalGridSlots).toBe('88');
  });

  it('总藏品数量 3S/3b 误识别可纠正', () => {
    const p1 = parseGameIntelText('本次竞拍的总藏品数量为3S件');
    const p2 = parseGameIntelText('本次竞拍的总藏品数量为3b件');
    expect(p1.totalItems).toBe('35');
    expect(p2.totalItems).toBe('38');
  });

  it('总藏品数量句式含“约为”仍可识别', () => {
    const p = parseGameIntelText('本次竞拍的总藏品数量约为36件');
    expect(p.totalItems).toBe('36');
  });

  it('总 X 品数量上下文中容忍藏字误识别', () => {
    expect(parseGameIntelText('本次竞拍的总莓品数量为39件').totalItems).toBe('39');
  });

  it('用户样例：站品/栓色误字与紫色平均价值仍可识别', () => {
    const p = parseGameIntelText(`
      4 本 次 竞 担 的 总 站 品 数量 为 42 件
      -| 和 普 品 均 格 : 普 品 均 格
      尘 ” ”所 有 白色 和 绿色 品质 藏品 平均 占 位 约 1.84 格
      全 艾 哈 迈 德 :情报 汇聚
      本 次 竞拍 栓 色 品质 藏品 平均 格 数 约 为 3.66 格
      | 次 | 良品 存量 :良品 存量
      尘 ”。 蓝 色 品 质 藏品 的 总 数量 为 11
      必 3 私人 金库 竞拍 信息
      所 有 紫色 品质 藏品 的 平均 价值 约 为 7588.14
      全 艾 哈 迈 德 :情报 汇聚
      本 次 竞拍 紫色 品质 藏品 平均 格 数 约 为 2.64 格
      -| 侈 | 普 品 扫描 : 普 品 扫描
      ”所 有 白色 和 绿色 品质 藏品 总 占 位 数 为 24 格
    `);
    expect(p.totalItems).toBe('42');
    expect(p.wgAvg).toBe('1.84');
    expect(p.orangeAvg).toBe('3.66');
    expect(p.blueCount).toBe('11');
    expect(p.purpleAvgValue).toBe('7588.14');
    expect(p.purpleAvg).toBe('2.64');
    expect(p.wgSlots).toBe('24');
  });

  it('用户样例：新一轮三条情报不会产生额外旧字段', () => {
    const p = parseGameIntelText(`
      奢华 养老 院 : 竞 拍 信息
      PE 。 所 有 藏品 总 占用 的 格子 数量 为 67 格
      全 艾 哈 迈 德 :情报 汇聚
      点 从 本 次 竞拍 的 总 藏品 数量 为 27 件
      -| 硬 普 品 均 格 : 普 品 均 格
      兰 ”。 所 有 白色 和 绿色 品质 藏品 平均 占 位 约 1.6 格
    `);
    expect(p.collectionTotalGridSlots).toBe('67');
    expect(p.totalItems).toBe('27');
    expect(p.wgAvg).toBe('1.6');
    expect(p.wgSlots).toBeUndefined();
    expect(p.orangeAvg).toBeUndefined();
    expect(p.blueCount).toBeUndefined();
    expect(p.purpleAvg).toBeUndefined();
    expect(p.purpleAvgValue).toBeUndefined();
    expect(p.collectionAvgGrid).toBeUndefined();
    expect(p.blueCollectionAvgGrid).toBeUndefined();
  });

  it('用户样例：蕊品误字可还原为藏品数量', () => {
    const p = parseGameIntelText(`
      ‖ 轴 本 次 竞拍 的 总 蕊 品 数量 为 40 件
      -| 硬 普 品 均 格 : 普 品 均 格
      将 ”所 有 白色 和 绿色 品质 藏品 平均 占 位 约 1.91 格
      全 艾 哈 迈 德 :情报 汇聚
      本 次 竞拍 栓 色 品质 藏品 平均 格 数 约 为 2.75 格
      | 次， 良品 存量 :良品 存量
      尘 ” 蓝 色 品 质 藏品 的 总 数量 为 16
      让 极 客 改造 屋 :竞拍 信息
      请 才 随机 显示 3 件 藏品 的 品质
      全 艾 哈 近 德 :情报 汇聚
      本 次 竞拍 紫色 品质 藏品 平均 格 数 约 为 4 格
      -| 仿 ， 普 品 扫描 : 普 品 扫描
      ”所 有 白色 和 绿色 品质 藏品 总 占 位 数 为 23 格
    `);
    expect(p.totalItems).toBe('40');
    expect(p.wgAvg).toBe('1.91');
    expect(p.orangeAvg).toBe('2.75');
    expect(p.blueCount).toBe('16');
    expect(p.purpleAvg).toBe('4');
    expect(p.wgSlots).toBe('23');
  });

  it('用户样例：金色按橙色处理并识别橙色平均价值', () => {
    const p = parseGameIntelText(`
      ee 本 和 攻 Tv 刘 间
      极 客 改造 屋 :竞拍 信息
      一
      富 s 。 所 有 金色 品质 藏品 的 平均 价值 约 为 25226.5
      全 艾 哈 远 德 :情报 汇聚
      本 次 竞拍 的 总 藏 吕 数 量 为 4 件
      -二 普 品 均 格 : 普 品 均 格
      | 尘 ”。 所 有 白色 和 绿色 品质 藏品 平均 占 位 约 2.2 格
      全 艾 哈 远 德 ,情报 汇聚
      本 次 竞拍 橙色 品质 藏 吕 平 均 格 数 约 为 3.25 格
      -| 个 | 良品 存量 :良品 存量
      尘 ”。。 蓝 色 品质 藏品 的 总 数量 为 13
    `);
    expect(p.orangeAvgValue).toBe('25226.5');
    expect(p.totalItems).toBe('4');
    expect(p.wgAvg).toBe('2.2');
    expect(p.orangeAvg).toBe('3.25');
    expect(p.blueCount).toBe('13');
  });

  it('用户样例：金色道具数量不应污染橙色平均格数', () => {
    const p = parseGameIntelText(`
      4 本 次 葛 拍 的 总 纪 品 数量 为 29 件
      | 重 普 品 均 格 : 普 品 均 格
      “ 尘 ”” 所 有 和 白色 和 绿色 品质 藏 虽 平 均 占 位 约 2.88 格
      全 艾 哈 德 情报 汇聚
      本 次 竞拍 栓 色 品质 藏 吕 平 均 格 数 约 为 1.75 格
      | 辣 ， 良品 存量 :良品存量
      尘 ” 蓝 色 品质 藏品 的 总 数量 为 7
      古本 和 夫 各 别 村 竞拍 信息
      全 本 场 拍卖 共有 人 金色 品质 道具 4 件
      _ 全 艾 哈 迈 德 情 报 汇聚
      本 次 竞拍 紫色 品质 藏 吕 平 均 格 数 约 为 2.57 格
      -| 从 | 普 品 扫描 : 普 品 扫描
      ”所 有 白色 和 绿色 品质 藏品 总 占 位 数 为 26 格
    `);
    expect(p.totalItems).toBe('29');
    expect(p.wgAvg).toBe('2.88');
    expect(p.orangeAvg).toBe('1.75');
    expect(p.orangeFixedCount).toBe('4');
    expect(p.blueCount).toBe('7');
    expect(p.purpleAvg).toBe('2.57');
    expect(p.wgSlots).toBe('26');
  });

  it('可识别紫色品质道具为紫色确定数量', () => {
    const p = parseGameIntelText('全本场拍卖共有紫色品质道具12件');
    expect(p.purpleFixedCount).toBe('12');
  });

  it('可识别本场拍卖共有金色/紫色品质道具件数', () => {
    const p = parseGameIntelText(`
      本场拍卖共有金色品质道具6件
      本场拍卖共有紫色品质道具9件
    `);
    expect(p.orangeFixedCount).toBe('6');
    expect(p.purpleFixedCount).toBe('9');
  });

  it('可识别金色/橙色/紫色品质藏品总数量为确定数量', () => {
    const p = parseGameIntelText(`
      金色品质藏品的总数量为6
      橙色品质产品的总数量为7
      紫色品质藏品的总数量为9
    `);
    expect(p.orangeFixedCount).toBe('7');
    expect(p.purpleFixedCount).toBe('9');
  });

  it('柴色误字可还原为紫色平均格数', () => {
    const p = parseGameIntelText('候 人 本 次 竞拍 柴 色 品 质 藏品 平均 格 数 约 为 2.61 格');
    expect(p.purpleAvg).toBe('2.61');
  });

  it('可识别金色/橙色/紫色总占用格子数量', () => {
    const p = parseGameIntelText(`
      金色品质总占用的格子数量为13格
      橙色品质藏品总格数为14格
      紫色品质藏品总占位数为22格
    `);
    expect(p.orangeTotalSlots).toBe('14');
    expect(p.purpleTotalSlots).toBe('22');
  });

  it('用户 Paddle 多行样例（fixture）：按行识别，紫色总格数不得误填 14', () => {
    const text = readFileSync(join(fixtureDir, 'user-paddle-multiline.txt'), 'utf8');
    const p = parseGameIntelText(text);
    expect(p.blueCount).toBe('15');
    expect(p.orangeFixedCount).toBe('6');
    expect(p.purpleAvg).toBe('3');
    expect(p.wgSlots).toBe('14');
    expect(p.blueCollectionAvgGrid).toBe('3.2');
    expect(p.purpleTotalSlots).toBeUndefined();
    expect(p.purpleAvgValue).toBeUndefined();
    expect(p.totalItems).toBeUndefined();
  });
});
