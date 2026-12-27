import { describe, expect, it } from 'vitest';
import { findRussianHyphenPoints, wrapClueText } from '../src/core/hyphenator';

describe('Russian hyphenator & clue wrapper', () => {
  it('never leaves 1-letter orphans or starts syllable with ь/ъ/й', () => {
    const samples = ['электричество', 'космонавтика', 'майор', 'объявление', 'коньки', 'касса', 'роза'];
    for (const word of samples) {
      const pts = findRussianHyphenPoints(word);
      for (const idx of pts) {
        expect(idx).toBeGreaterThanOrEqual(2);
        expect(word.length - idx).toBeGreaterThanOrEqual(2);
        expect(['й', 'ь', 'ъ']).not.toContain(word[idx].toLowerCase());
      }
    }
    expect(findRussianHyphenPoints('коньки')).toContain(4); // конь-ки
    expect(findRussianHyphenPoints('майор')).toContain(3); // май-ор
    expect(findRussianHyphenPoints('касса')).toContain(3); // кас-са
  });

  it('wraps long Russian clues cleanly inside narrow cell width', () => {
    const measure = (s: string) => s.length * 6; // deterministic monospace width proxy
    const res = wrapClueText('Художественная картина на экране', 60, measure, 4);
    expect(res.truncated).toBe(false);
    expect(res.lines.length).toBeLessThanOrEqual(4);
    for (const line of res.lines) {
      expect(measure(line)).toBeLessThanOrEqual(60);
    }
  });
});
