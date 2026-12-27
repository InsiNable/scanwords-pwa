import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ScanwordGenerator } from '../src/core/generator';
import { LexiconIndex } from '../src/core/lexiconIndex';
import { SIZE_LIST } from '../src/core/models';
import { ScanwordValidator } from '../src/core/validator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const lexiconPath = path.resolve(__dirname, '..', 'public', 'assets', 'lexicon', 'ru_scanwords_v1.tsv');

function loadLexicon(): LexiconIndex {
  const tsv = fs.readFileSync(lexiconPath, 'utf8');
  return LexiconIndex.fromTsvText(tsv);
}

describe('LexiconIndex & ScanwordGenerator', () => {
  const lexicon = loadLexicon();

  it('loads all 7,141 verified Russian words from ru_scanwords_v1.tsv', () => {
    expect(lexicon.totalWords).toBe(7141);
  });

  it('generates valid deterministic puzzles across all 4 sizes', () => {
    const generator = new ScanwordGenerator(lexicon);

    SIZE_LIST.forEach((size, idx) => {
      const cfg = {
        size,
        difficulty: 'MEDIUM' as const,
        allowSplitClues: true,
        includeKeyword: true,
        seed: 42000 + idx,
        timeBudgetMs: 1200,
      };
      const outcome = generator.generate(cfg);
      const validation = ScanwordValidator.validate(outcome.puzzle);
      expect(validation.errors, `Validation failed for ${size}`).toEqual([]);
      expect(outcome.metrics.wordCount).toBeGreaterThanOrEqual(8);
      expect(outcome.metrics.densityPercent).toBeGreaterThanOrEqual(45);

      const repeat = generator.generate(cfg);
      expect(repeat.puzzle.clues).toEqual(outcome.puzzle.clues);
      expect(repeat.puzzle.keyword).toEqual(outcome.puzzle.keyword);
    });
  });

  it('generates valid puzzle without split clues', () => {
    const generator = new ScanwordGenerator(lexicon);
    const outcome = generator.generate({
      size: 'MINI',
      difficulty: 'EASY',
      allowSplitClues: false,
      includeKeyword: true,
      seed: 7777,
      timeBudgetMs: 1200,
    });
    expect(ScanwordValidator.validate(outcome.puzzle).isValid).toBe(true);
    expect(outcome.metrics.splitClueCells).toBe(0);
    expect(outcome.puzzle.keyword).not.toBeNull();
  });

  it('enforces clean tier distributions across EASY, MEDIUM, and HARD', () => {
    const tierByWord = new Map(lexicon.allEntries.map((e) => [e.word, e.tier]));
    const generator = new ScanwordGenerator(lexicon);

    // 1. EASY: 100% Tier 1
    let easyT1 = 0;
    let easyTotal = 0;
    for (let i = 1; i <= 5; i++) {
      const p = generator.generate({
        size: 'MINI',
        difficulty: 'EASY',
        allowSplitClues: true,
        includeKeyword: true,
        seed: 10000 + i,
        timeBudgetMs: 700,
      }).puzzle;
      for (const c of p.clues) {
        easyTotal++;
        if (tierByWord.get(c.answer) === 1) easyT1++;
      }
    }
    expect(easyT1).toBe(easyTotal);

    // 2. MEDIUM: Tier 2 + Tier 1, 0% Tier 3
    let medT1 = 0;
    let medT2 = 0;
    let medT3 = 0;
    for (let i = 1; i <= 5; i++) {
      const p = generator.generate({
        size: 'CLASSIC',
        difficulty: 'MEDIUM',
        allowSplitClues: true,
        includeKeyword: true,
        seed: 20000 + i,
        timeBudgetMs: 800,
      }).puzzle;
      for (const c of p.clues) {
        const t = tierByWord.get(c.answer);
        if (t === 1) medT1++;
        else if (t === 2) medT2++;
        else if (t === 3) medT3++;
      }
    }
    const medTotal = medT1 + medT2 + medT3;
    const medT2Pct = Math.floor((medT2 * 100) / medTotal);
    expect(medT3).toBe(0);
    expect(medT2Pct).toBeGreaterThanOrEqual(50);
    expect(medT2Pct).toBeLessThanOrEqual(78);

    // 3. HARD: Tier 3 + Tier 2, 0% Tier 1, GIANT density >= 55%
    let hardT1 = 0;
    let hardT2 = 0;
    let hardT3 = 0;
    for (let i = 1; i <= 6; i++) {
      const outcome = generator.generate({
        size: 'GIANT',
        difficulty: 'HARD',
        allowSplitClues: true,
        includeKeyword: true,
        seed: 404000 + i * 7919,
        timeBudgetMs: 1200,
      });
      expect(outcome.metrics.densityPercent).toBeGreaterThanOrEqual(55);
      for (const c of outcome.puzzle.clues) {
        const t = tierByWord.get(c.answer);
        if (t === 1) hardT1++;
        else if (t === 2) hardT2++;
        else if (t === 3) hardT3++;
      }
    }
    const hardTotal = hardT1 + hardT2 + hardT3;
    const hardT3Pct = Math.floor((hardT3 * 100) / hardTotal);
    const hardT2Pct = Math.floor((hardT2 * 100) / hardTotal);
    expect(hardT1).toBe(0);
    expect(hardT3Pct).toBeGreaterThanOrEqual(60);
    expect(hardT3Pct).toBeLessThanOrEqual(78);
    expect(hardT2Pct).toBeGreaterThanOrEqual(22);
    expect(hardT2Pct).toBeLessThanOrEqual(40);
  }, 30_000);
});
