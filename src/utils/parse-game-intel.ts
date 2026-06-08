/**
 * 从 OCR 按行抽取石油王表单字段（纯规则，无云 API）。
 * 每行独立匹配，行与行互不影响；新句式在 `INTEL_PATTERNS` 增加一条并在 fixtures 加样例。
 */

export type IntelFormPatch = Partial<{
  totalItems: string;
  wgAvg: string;
  wgSlots: string;
  wgFixedCount: string;
  orangeAvg: string;
  orangeAvgValue: string;
  orangeFixedCount: string;
  orangeTotalSlots: string;
  blueCount: string;
  purpleAvg: string;
  purpleAvgValue: string;
  purpleFixedCount: string;
  purpleTotalSlots: string;
  collectionTotalGridSlots: string;
  collectionAvgGrid: string;
  blueCollectionAvgGrid: string;
}>;

type IntelPattern = {
  field: keyof IntelFormPatch;
  re: RegExp;
};

const GRID_UNIT = '(?:[格恪]?)';
const DEC = '(\\d+(?:\\.\\d+)?)';
const INT = '([\\dBbSsOoIl]{1,4})';
const SEP = '[^\\d]{0,18}';
/** 行内汉字间隙（规范化后无空白）；不跨行，行级解析在 `splitOcrIntelLines`。 */
const GAP = '[\\u4e00-\\u9fa5]*?';
const ITEM_WORD = '(?:藏品|藏[\\u4e00-\\u9fa5]|[\\u4e00-\\u9fa5]品)';
const TOTAL_ITEMS_LABEL = `总${ITEM_WORD}数量`;
const ORANGE_COLOR = `(?:橙色|检色|栓色|金色(?=(?:品质)?${ITEM_WORD}))`;
const AVG_GRID_LABEL = '(?:平均格数|平均占用(?:的)?格子数量|平均占位)';

const INTEL_PATTERNS: IntelPattern[] = [
  { field: 'totalItems', re: new RegExp(`${TOTAL_ITEMS_LABEL}(?:为|约为|共|是)?${SEP}${INT}\\s*件?`, 'u') },
  {
    field: 'wgAvg',
    re: new RegExp(`(?:白色|绿色|白绿|白色和绿色)${GAP}平均占位${SEP}${DEC}\\s*${GRID_UNIT}`, 'u'),
  },
  {
    field: 'wgSlots',
    re: new RegExp(`(?:白色|绿色|白绿|白色和绿色)${GAP}总占位(?:数)?${SEP}${INT}\\s*${GRID_UNIT}`, 'u'),
  },
  {
    field: 'orangeAvg',
    re: new RegExp(`${ORANGE_COLOR}${GAP}${AVG_GRID_LABEL}${SEP}${DEC}\\s*${GRID_UNIT}`, 'u'),
  },
  {
    field: 'orangeAvgValue',
    re: new RegExp(`${ORANGE_COLOR}(?:品质)?${ITEM_WORD}${GAP}平均价值${SEP}${DEC}`, 'u'),
  },
  {
    field: 'orangeFixedCount',
    re: new RegExp(`(?:橙色|金色)(?:品质)?(?:道具|${ITEM_WORD}${GAP}总数量)${SEP}${INT}\\s*件?`, 'u'),
  },
  {
    field: 'orangeTotalSlots',
    re: new RegExp(`(?:橙色|金色)(?:品质)?${GAP}(?:总占用(?:的)?格子数量|总占位(?:数)?|总格数)${SEP}${INT}\\s*${GRID_UNIT}`, 'u'),
  },
  { field: 'blueCount', re: new RegExp(`蓝色${GAP}总数量${SEP}${INT}`, 'u') },
  { field: 'purpleAvg', re: new RegExp(`紫色${GAP}${AVG_GRID_LABEL}${SEP}${DEC}\\s*${GRID_UNIT}`, 'u') },
  {
    field: 'purpleAvgValue',
    re: new RegExp(`紫色(?:品质)?${ITEM_WORD}${GAP}平均价值${SEP}${DEC}`, 'u'),
  },
  {
    field: 'purpleFixedCount',
    re: new RegExp(`紫色(?:品质)?(?:道具|${ITEM_WORD}${GAP}总数量)${SEP}${INT}\\s*件?`, 'u'),
  },
  {
    field: 'purpleTotalSlots',
    re: new RegExp(`紫色(?:品质)?${GAP}(?:总占用(?:的)?格子数量|总占位(?:数)?|总格数)${SEP}${INT}\\s*${GRID_UNIT}`, 'u'),
  },
  {
    field: 'collectionTotalGridSlots',
    re: new RegExp(
      `(?:总仓储空间|所有藏品(?:的)?总格数|所有藏品总占用(?:的)?格子数量)${SEP}${INT}\\s*${GRID_UNIT}`,
      'u',
    ),
  },
  {
    field: 'collectionAvgGrid',
    re: new RegExp(
      `(?:总藏品${GAP}平均格数|每件${ITEM_WORD}${GAP}平均占用的?格子数量)${SEP}${DEC}\\s*${GRID_UNIT}`,
      'u',
    ),
  },
  {
    field: 'blueCollectionAvgGrid',
    re: new RegExp(`(?:蓝色藏品|蓝色品质藏品)${GAP}${AVG_GRID_LABEL}${SEP}${DEC}\\s*${GRID_UNIT}`, 'u'),
  },
];

/** 常见 OCR 误字（在去掉空格后替换）。 */
function applyOcrCorrections(compact: string): string {
  return compact
    .replace(/[检栓]色/g, '橙色')
    .replace(/柴色/g, '紫色')
    .replace(/[站蕊]品/g, '藏品')
    .replace(/恪/g, '格')
    // 数字场景常见：88 被识别为 8B / 8b / B8。
    .replace(/(\d)[Bb](?=\d|格)/g, '$18')
    .replace(/(?<=\d|为)[Bb](\d)/g, '8$1')
    // 0/8 易混淆，先做保守修正（仅夹在数字间）。
    .replace(/(\d)[Oo](?=\d)/g, '$10');
}

function normalizeNumericToken(token: string): string {
  return token
    .replace(/[Bb]/g, '8')
    .replace(/[Ss]/g, '5')
    .replace(/[Oo]/g, '0')
    .replace(/[Il]/g, '1');
}

/**
 * 规范化 OCR 文本供规则匹配：
 * 1. 全角数字 → 半角
 * 2. 去掉所有空白（Tesseract 常在汉字间插空格）
 * 3. 去掉 UI 符号噪声
 * 4. 修正常见误字
 */
export function normalizeOcrText(raw: string): string {
  let t = raw.replace(/\u3000/g, '').replace(/．/g, '.');
  t = t.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

  t = t.replace(/[\s\r\n\t]+/g, '');
  t = t.replace(/[：:｜|「」""''【】[\]◇<>「」、，。；；…·•]/g, '');
  return applyOcrCorrections(t);
}

export type IntelParseResult = {
  patch: IntelFormPatch;
  /** 预留：展示层可按字段覆盖默认名称。 */
  displayLabels: Partial<Record<keyof IntelFormPatch, string>>;
};

/** 按 OCR 换行切分；每行单独跑规则，上一行与下一行无关。 */
export function splitOcrIntelLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function parseGameIntelFromCompact(compact: string): IntelFormPatch {
  const patch: IntelFormPatch = {};

  for (const { field, re } of INTEL_PATTERNS) {
    const matches = [...compact.matchAll(new RegExp(re.source, re.flags + 'g'))];
    const last = matches.length > 0 ? matches[matches.length - 1] : undefined;
    if (!last?.[1]) {
      continue;
    }
    patch[field] = normalizeNumericToken(last[1]);
  }

  return patch;
}

export function parseGameIntelText(raw: string): IntelFormPatch {
  return parseGameIntelDetailed(raw).patch;
}

/** 从 OCR 文本抽取字段；按行独立匹配后合并（后行覆盖同名字段）。 */
export function parseGameIntelDetailed(raw: string): IntelParseResult {
  const patch: IntelFormPatch = {};
  const displayLabels: Partial<Record<keyof IntelFormPatch, string>> = {};

  for (const line of splitOcrIntelLines(raw)) {
    const linePatch = parseGameIntelFromCompact(normalizeOcrText(line));
    for (const [field, value] of Object.entries(linePatch) as [keyof IntelFormPatch, string][]) {
      if (value !== undefined && value.trim() !== '') {
        patch[field] = value.trim();
      }
    }
  }

  return { patch, displayLabels };
}

/** 合并补丁：仅覆盖 patch 中非空字段。 */
export function mergeIntelPatches(
  base: IntelFormPatch,
  incoming: IntelFormPatch,
): IntelFormPatch {
  const out = { ...base };
  for (const [key, value] of Object.entries(incoming) as [keyof IntelFormPatch, string][]) {
    if (value !== undefined && value.trim() !== '') {
      out[key] = value.trim();
    }
  }
  return out;
}
