import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGameIntelText } from './parse-game-intel';

type BatchCase = {
  id: string;
  expect: Record<string, string>;
  text: string;
};

const batchPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../ocr-eval/results/rapid_batch_stdout.json',
);
const cases: BatchCase[] = JSON.parse(
  readFileSync(batchPath, 'utf-8').replace(/^\uFEFF/, ''),
);

describe('RapidOCR batch vs ground truth', () => {
  for (const row of cases) {
    it(row.id, () => {
      const patch = parseGameIntelText(row.text);
      const mismatches: string[] = [];
      for (const [field, expected] of Object.entries(row.expect)) {
        const got = patch[field as keyof typeof patch];
        if (got !== expected) {
          mismatches.push(`${field}: expected ${expected}, got ${got ?? '(missing)'}`);
        }
      }
      expect(mismatches, mismatches.join('\n')).toEqual([]);
    });
  }
});
