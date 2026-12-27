/**
 * Compact Russian syllable hyphenation & Canvas clue line-wrapping engine.
 * Guarantees crisp Russian hyphenation inside narrow clue cells on every OS/browser.
 */

const VOWELS = new Set([
  'а', 'е', 'ё', 'и', 'о', 'у', 'ы', 'э', 'ю', 'я',
  'А', 'Е', 'Ё', 'И', 'О', 'У', 'Ы', 'Э', 'Ю', 'Я',
]);

const SPECIAL_NON_START = new Set(['й', 'ь', 'ъ', 'Й', 'Ь', 'Ъ']);

function isVowel(ch: string): boolean {
  return VOWELS.has(ch);
}

function isRussianAlpha(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x0410 && code <= 0x044f) ||
    code === 0x0401 ||
    code === 0x0451
  );
}

/**
 * Returns valid split indices (1..word.length-1) where a hyphen can be inserted
 * inside a Russian word following standard Russian hyphenation rules:
 * - Never leave 1 character alone on either side (min 2 chars per part).
 * - Each part must contain at least one vowel.
 * - Never start a syllable with Й, Ь, Ъ.
 * - Split double consonants between them; prefer CV boundaries.
 */
export function findRussianHyphenPoints(word: string): number[] {
  const len = word.length;
  if (len < 4) return [];

  // Precompute whether prefix/suffix has a vowel
  const hasVowelBefore = new Uint8Array(len + 1);
  for (let i = 0; i < len; i++) {
    hasVowelBefore[i + 1] = hasVowelBefore[i] || (isVowel(word[i]) ? 1 : 0);
  }
  const hasVowelFrom = new Uint8Array(len + 1);
  for (let i = len - 1; i >= 0; i--) {
    hasVowelFrom[i] = hasVowelFrom[i + 1] || (isVowel(word[i]) ? 1 : 0);
  }

  const points: number[] = [];
  for (let i = 2; i <= len - 2; i++) {
    if (!hasVowelBefore[i] || !hasVowelFrom[i]) continue;
    const prev = word[i - 1];
    const curr = word[i];
    if (!isRussianAlpha(prev) || !isRussianAlpha(curr)) continue;

    // Never start next line with й/ь/ъ
    if (SPECIAL_NON_START.has(curr)) continue;

    // Splitting right after ь/ъ/й is always natural
    if (SPECIAL_NON_START.has(prev)) {
      points.push(i);
      continue;
    }

    const prevV = isVowel(prev);
    const currV = isVowel(curr);

    // Between two vowels (e.g. пи-анино, ге-рой -> only if both sides have >= 2 chars)
    if (prevV && currV) {
      points.push(i);
      continue;
    }

    // Vowel followed by consonant + vowel (open syllable: ко-рова, ба-рабан)
    if (prevV && !currV && i + 1 < len && isVowel(word[i + 1])) {
      points.push(i);
      continue;
    }

    // Consonant cluster: split between two consonants (e.g. кос-мос, прог-рамма, кас-са)
    if (!prevV && !currV) {
      // Avoid breaking right before a consonant followed by ь/ъ if possible, unless double
      const nextIsSign = i + 1 < len && SPECIAL_NON_START.has(word[i + 1]);
      if (!nextIsSign || prev.toLowerCase() === curr.toLowerCase()) {
        points.push(i);
      }
    }
  }

  return points;
}

export interface WrappedTextResult {
  lines: string[];
  truncated: boolean;
}

/**
 * Wraps [text] into at most [maxLines] lines fitting within [maxWidth],
 * using Russian hyphenation when a word is too wide for a line.
 */
export function wrapClueText(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
  maxLines: number,
): WrappedTextResult {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { lines: [], truncated: false };

  // Split tokens preserving explicit hyphens as breakable points (e.g. "пресс-центр")
  const rawWords = cleaned.split(' ');
  const tokens: Array<{ text: string; joinSpace: boolean }> = [];
  for (let i = 0; i < rawWords.length; i++) {
    const w = rawWords[i];
    if (w.includes('-') && w.length > 3 && !w.startsWith('-') && !w.endsWith('-')) {
      const parts = w.split('-');
      for (let p = 0; p < parts.length; p++) {
        const piece = p < parts.length - 1 ? `${parts[p]}-` : parts[p];
        tokens.push({ text: piece, joinSpace: p === 0 && i > 0 });
      }
    } else {
      tokens.push({ text: w, joinSpace: i > 0 });
    }
  }

  const lines: string[] = [];
  let currentLine = '';
  let truncated = false;
  let tokenIdx = 0;

  while (tokenIdx < tokens.length) {
    const tok = tokens[tokenIdx];
    const sep = currentLine.length > 0 && tok.joinSpace ? ' ' : '';
    const candidate = currentLine + sep + tok.text;

    if (measureWidth(candidate) <= maxWidth) {
      currentLine = candidate;
      tokenIdx++;
      continue;
    }

    // If current line already has content, try hyphenating this token to fill space,
    // or wrap to next line if there are lines left.
    if (lines.length + 1 < maxLines) {
      if (currentLine.length > 0) {
        // Check if word itself fits cleanly on a fresh line without hyphenation
        if (measureWidth(tok.text) <= maxWidth) {
          lines.push(currentLine);
          currentLine = tok.text;
          tokenIdx++;
          continue;
        }
        // Word is wider than maxWidth even alone -> try fitting a hyphenated prefix onto currentLine
        const splitOnCurrent = findBestHyphenSplit(
          tok.text,
          maxWidth,
          (prefix) => measureWidth(currentLine + sep + prefix),
        );
        if (splitOnCurrent) {
          lines.push(currentLine + sep + splitOnCurrent.head);
          currentLine = '';
          tokens[tokenIdx] = { text: splitOnCurrent.tail, joinSpace: false };
          continue;
        }
        // Otherwise move to next line and hyphenate there
        lines.push(currentLine);
        currentLine = '';
        continue;
      }

      // currentLine is empty, and tok.text > maxWidth -> hyphenate!
      const split = findBestHyphenSplit(tok.text, maxWidth, measureWidth);
      if (split) {
        lines.push(split.head);
        tokens[tokenIdx] = { text: split.tail, joinSpace: false };
        continue;
      }

      // Fallback: hard character break with hyphen if no Russian syllable point fits
      const hard = hardBreakWord(tok.text, maxWidth, measureWidth);
      lines.push(hard.head);
      if (hard.tail) {
        tokens[tokenIdx] = { text: hard.tail, joinSpace: false };
      } else {
        tokenIdx++;
      }
      continue;
    }

    // Last line reached and remaining tokens do not fit -> ellipsize
    truncated = true;
    const remaining = [
      currentLine,
      ...tokens.slice(tokenIdx).map((t, idx) => (idx === 0 && !currentLine ? t.text : (t.joinSpace ? ' ' : '') + t.text)),
    ]
      .join('')
      .trim();
    lines.push(ellipsizeToFit(remaining, maxWidth, measureWidth));
    currentLine = '';
    break;
  }

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return { lines, truncated };
}

function findBestHyphenSplit(
  word: string,
  maxWidth: number,
  measureHead: (head: string) => number,
): { head: string; tail: string } | null {
  const points = findRussianHyphenPoints(word);
  for (let i = points.length - 1; i >= 0; i--) {
    const idx = points[i];
    const head = word.slice(0, idx) + '-';
    if (measureHead(head) <= maxWidth) {
      return { head, tail: word.slice(idx) };
    }
  }
  return null;
}

function hardBreakWord(
  word: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): { head: string; tail: string } {
  for (let i = word.length - 1; i >= 2; i--) {
    const head = word.slice(0, i) + '-';
    if (measureWidth(head) <= maxWidth) {
      return { head, tail: word.slice(i) };
    }
  }
  return { head: word.slice(0, 1), tail: word.slice(1) };
}

function ellipsizeToFit(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): string {
  if (measureWidth(text) <= maxWidth) return text;
  let lo = 1;
  let hi = text.length;
  let best = '…';
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const cand = text.slice(0, mid).trimEnd() + '…';
    if (measureWidth(cand) <= maxWidth) {
      best = cand;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}
