import { DIFFICULTY_META, type PuzzleDifficulty, RussianAlphabet } from './models';
import type { SeededRandom } from './prng';

export interface LexiconEntry {
  word: string;
  /** Normalized uppercase without Ё (Ё -> Е) for seamless grid intersections. */
  normWord: string;
  tier: number;
  clues: string[];
}

export const WILDCARD = '\u0000';
const ALPHABET = RussianAlphabet.LETTERS_NO_YO; // 32 letters
const ALPHABET_SIZE = 32;

const PLEASANT_KEYWORDS = [
  'РАДУГА', 'ОСТРОВ', 'ПОБЕДА', 'КОСМОС', 'ЗВЕЗДА', 'ПРИРОДА', 'СВОБОДА', 'ВЕРШИНА',
  'ГАРМОНИЯ', 'НАДЕЖДА', 'РОДИНА', 'ДРУЖБА', 'УЛЫБКА', 'РАССВЕТ', 'АПЕЛЬСИН', 'ШОКОЛАД',
  'КОМПАС', 'ВОДОПАД', 'ЗАГАДКА', 'КРИСТАЛЛ', 'МЕЛОДИЯ', 'ПАРУСНИК', 'СНЕЖИНКА', 'ФОНТАН',
  'ЭВЕРЕСТ', 'ЯНТАРЬ', 'КАПИТАН', 'МАГНИТ', 'ОРХИДЕЯ', 'ПИРАМИДА', 'САМОЛЁТ', 'СЕРДЦЕ',
  'УРАГАН', 'ХРУСТАЛЬ', 'ЧЕМПИОН', 'ШТУРМАН', 'ЭКВАТОР', 'ЮПИТЕР', 'АКВАРЕЛЬ', 'АТЛАНТИДА',
  'БАБОЧКА', 'БЕРЕГ', 'БИРЮЗА', 'БРИЗ', 'ВАСИЛЁК', 'ВЕТЕР', 'ВИШНЯ', 'ВОЛНА',
  'ГАЛАКТИКА', 'ГОРИЗОНТ', 'ГРАНАТ', 'ДЕЛЬФИН', 'ДОЛИНА', 'ЖАСМИН', 'ЖЕМЧУГ', 'ЗАКАТ',
  'ИЗУМРУД', 'ИСКРА', 'КАРАВАН', 'КАРНАВАЛ', 'КЕДР', 'КИПАРИС', 'КЛЮЧИК', 'КОМЕТА',
  'КОРАБЛЬ', 'КОРОНА', 'ЛАГУНА', 'ЛАНДЫШ', 'ЛАСТОЧКА', 'ЛЕГЕНДА', 'ЛЕТОПИСЬ', 'ЛИМОНАД',
  'ЛУЧИК', 'МАЛАХИТ', 'МАНДАРИН', 'МАРШРУТ', 'МАЯК', 'МЕДВЕДЬ', 'МЕТЕОР', 'МИРАЖ',
  'МОЗАИКА', 'МОЛНИЯ', 'МОРСКОЙ', 'МУДРОСТЬ', 'НЕПТУН', 'ОБЛАКО', 'ОГОНЁК', 'ОКЕАН',
  'ОЛИМП', 'ОРЕХ', 'ОРБИТА', 'ОТКРЫТИЕ', 'ПАЛИТРА', 'ПАЛЬМА', 'ПЕГАС', 'ПЕРЕВАЛ',
  'ПЛАНЕТА', 'ПОДАРОК', 'ПОДСОЛНУХ', 'ПОЛЁТ', 'ПОЛЯРНИК', 'ПОРТРЕТ', 'ПРАЗДНИК', 'ПРИБОЙ',
  'ПРОСТОР', 'ПТИЦА', 'РАДОСТЬ', 'РАКЕТА', 'РОДНИК', 'РОМАШКА', 'РОМАНТИК', 'РУБИН',
  'САДОВНИК', 'САПФИР', 'САТУРН', 'СВЕТОЧ', 'СЕВЕР', 'СЕКРЕТ', 'СИЯНИЕ', 'СКАЗКА',
  'СКРИПКА', 'СНЕГИРЬ', 'СОЗВЕЗДИЕ', 'СОКОЛ', 'СОЛНЦЕ', 'СОЛОВЕЙ', 'СОНАТА', 'СПАСАТЕЛЬ',
  'СПУТНИК', 'СТАДИОН', 'СТИХИЯ', 'СТРАНА', 'СТРЕЛА', 'СТРУНА', 'СУВЕНИР', 'СЧАСТЬЕ',
  'ТАЛИСМАН', 'ТЕАТР', 'ТЕПЛО', 'ТИШИНА', 'ТОПОЛЬ', 'ТРАДИЦИЯ', 'ТРИУМФ', 'ТРОПИНКА',
  'ТУРИСТ', 'ТЮЛЬПАН', 'УЗОР', 'УСПЕХ', 'УТРО', 'ФАКЕЛ', 'ФАНТАЗИЯ', 'ФЕНИКС',
  'ФИАЛКА', 'ФЛЕЙТА', 'ФЛОТИЛИЯ', 'ФОНАРИК', 'ФРЕГАТ', 'ХАРАКТЕР', 'ХРАБРОСТЬ', 'ЦВЕТОК',
  'ЦИТАДЕЛЬ', 'ЧАЙКА', 'ЧУДО', 'ШАТЁР', 'ШЕДЕВР', 'ШИПОВНИК', 'ШКОЛЬНИК', 'ШТОРМ',
  'ЭКСПЕДИЦИЯ', 'ЭЛЕГИЯ', 'ЭНЕРГИЯ', 'ЭПОХА', 'ЭРУДИТ', 'ЭСТАФЕТА', 'ЭТЮД', 'ЮМОР',
  'ЮНОСТЬ', 'ЯБЛОНЯ', 'ЯКОРЬ', 'ЯРМАРКА', 'ЯСЕНЬ', 'ЯСТРЕБ', 'ЯХТСМЕН',
];

function charToIndex(c: string): number {
  const norm = RussianAlphabet.normalizeChar(c, false);
  return ALPHABET.indexOf(norm);
}

class LengthBucket {
  readonly length: number;
  readonly entries: LexiconEntry[];
  readonly count: number;
  readonly wordCount32: number;

  // letterMasks[pos][charIdx] -> Uint32Array bitset of words having charIdx at pos
  readonly letterMasks: Uint32Array[][];
  // tierMasks[maxTier] -> Uint32Array bitset of words with tier <= maxTier (1..3)
  readonly tierMasks: Uint32Array[];
  // exactTierMasks[tier] -> Uint32Array bitset of words with e.tier == tier (1..3)
  readonly exactTierMasks: Uint32Array[];
  // Non-zero 32-word block indices per exact tier for fast uniform sampling without index-0 bias
  readonly activeWordsByTier: Int32Array[];

  constructor(length: number, entries: LexiconEntry[]) {
    this.length = length;
    this.entries = entries;
    this.count = entries.length;
    this.wordCount32 = (this.count + 31) >>> 5;

    this.letterMasks = Array.from({ length }, () =>
      Array.from({ length: ALPHABET_SIZE }, () => new Uint32Array(this.wordCount32)),
    );
    this.tierMasks = Array.from({ length: 4 }, () => new Uint32Array(this.wordCount32));
    this.exactTierMasks = Array.from({ length: 4 }, () => new Uint32Array(this.wordCount32));

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const wordIdx = i >>> 5;
      const bit = (1 << (i & 31)) >>> 0;
      this.exactTierMasks[e.tier][wordIdx] |= bit;
      for (let t = e.tier; t <= 3; t++) {
        this.tierMasks[t][wordIdx] |= bit;
      }
      const nw = e.normWord;
      for (let pos = 0; pos < length; pos++) {
        const ci = charToIndex(nw[pos]);
        if (ci >= 0) {
          this.letterMasks[pos][ci][wordIdx] |= bit;
        }
      }
    }

    this.activeWordsByTier = Array.from({ length: 4 }, (_, t) => {
      if (t === 0) return new Int32Array(0);
      const active: number[] = [];
      for (let w = 0; w < this.wordCount32; w++) {
        if (this.exactTierMasks[t][w] !== 0) active.push(w);
      }
      return Int32Array.from(active);
    });
  }
}

/**
 * Fast 32-bit bitset-indexed Russian scanword lexicon supporting sub-millisecond
 * pattern matching (e.g. `_ О _ М _ _ А В Т`) in JS engines (V8 / JavaScriptCore).
 */
export class LexiconIndex {
  readonly allEntries: LexiconEntry[];
  private readonly buckets: Map<number, LengthBucket>;

  constructor(allEntries: LexiconEntry[]) {
    this.allEntries = allEntries;
    const grouped = new Map<number, LexiconEntry[]>();
    for (const e of allEntries) {
      const len = e.normWord.length;
      const arr = grouped.get(len);
      if (arr) arr.push(e);
      else grouped.set(len, [e]);
    }
    this.buckets = new Map();
    for (const [len, list] of grouped.entries()) {
      this.buckets.set(len, new LengthBucket(len, list));
    }
  }

  get totalWords(): number {
    return this.allEntries.length;
  }

  countByLength(length: number): number {
    return this.buckets.get(length)?.count ?? 0;
  }

  findCandidatesInExactTier(
    pattern: string[],
    tier: number,
    usedNormWords: Set<string>,
    rng: SeededRandom,
    maxCandidates = 12,
  ): LexiconEntry[] {
    const bucket = this.buckets.get(pattern.length);
    if (!bucket) return [];
    const t = Math.max(1, Math.min(3, tier));
    const activeBlocks = bucket.activeWordsByTier[t];
    if (activeBlocks.length === 0) return [];

    const exactMask = bucket.exactTierMasks[t];
    const masks: Uint32Array[] = [];
    for (let pos = 0; pos < pattern.length; pos++) {
      const ch = pattern[pos];
      if (ch !== WILDCARD) {
        const ci = charToIndex(ch);
        if (ci < 0) return [];
        masks.push(bucket.letterMasks[pos][ci]);
      }
    }

    const collectCap = Math.max(maxCandidates * 12, 96);
    const matches: LexiconEntry[] = [];
    const startIdx = activeBlocks.length > 1 ? rng.nextInt(activeBlocks.length) : 0;

    for (let offset = 0; offset < activeBlocks.length; offset++) {
      const w = activeBlocks[(startIdx + offset) % activeBlocks.length];
      let bits = exactMask[w];
      for (let m = 0; m < masks.length; m++) {
        bits &= masks[m][w];
        if (bits === 0) break;
      }
      while (bits !== 0) {
        const lsb = bits & -bits;
        const tz = 31 - Math.clz32(lsb);
        const idx = (w << 5) + tz;
        if (idx < bucket.count) {
          const entry = bucket.entries[idx];
          if (!usedNormWords.has(entry.normWord)) {
            matches.push(entry);
            if (matches.length >= collectCap) break;
          }
        }
        bits ^= lsb;
      }
      if (matches.length >= collectCap) break;
    }

    if (matches.length <= 1) return matches;
    rng.shuffle(matches);
    return matches.length > maxCandidates ? matches.slice(0, maxCandidates) : matches;
  }

  findSteeredCandidates(
    pattern: string[],
    preferredTier: number,
    fallbackTier: number | null,
    emergencyTier: number | null,
    usedNormWords: Set<string>,
    rng: SeededRandom,
    maxCandidates = 8,
  ): LexiconEntry[] {
    const primary = this.findCandidatesInExactTier(
      pattern,
      preferredTier,
      usedNormWords,
      rng,
      maxCandidates,
    );
    if (primary.length > 0) return primary;
    if (fallbackTier !== null && fallbackTier !== preferredTier) {
      const secondary = this.findCandidatesInExactTier(
        pattern,
        fallbackTier,
        usedNormWords,
        rng,
        maxCandidates,
      );
      if (secondary.length > 0) return secondary;
    }
    if (
      emergencyTier !== null &&
      emergencyTier !== preferredTier &&
      emergencyTier !== fallbackTier
    ) {
      return this.findCandidatesInExactTier(
        pattern,
        emergencyTier,
        usedNormWords,
        rng,
        maxCandidates,
      );
    }
    return [];
  }

  findCandidates(
    pattern: string[],
    maxTier: number,
    usedNormWords: Set<string>,
    rng: SeededRandom,
    maxCandidates = 36,
  ): LexiconEntry[] {
    const bucket = this.buckets.get(pattern.length);
    if (!bucket) return [];
    const tierMask = bucket.tierMasks[Math.max(1, Math.min(3, maxTier))];
    const words32 = bucket.wordCount32;
    const masks: Uint32Array[] = [];
    for (let pos = 0; pos < pattern.length; pos++) {
      const ch = pattern[pos];
      if (ch !== WILDCARD) {
        const ci = charToIndex(ch);
        if (ci < 0) return [];
        masks.push(bucket.letterMasks[pos][ci]);
      }
    }

    const matches: LexiconEntry[] = [];
    const startWord = words32 > 1 ? rng.nextInt(words32) : 0;
    const collectCap = maxCandidates * 4;

    for (let offset = 0; offset < words32; offset++) {
      const w = (startWord + offset) % words32;
      let bits = tierMask[w];
      if (bits === 0) continue;
      for (let m = 0; m < masks.length; m++) {
        bits &= masks[m][w];
        if (bits === 0) break;
      }
      while (bits !== 0) {
        const lsb = bits & -bits;
        const tz = 31 - Math.clz32(lsb);
        const idx = (w << 5) + tz;
        if (idx < bucket.count) {
          const entry = bucket.entries[idx];
          if (!usedNormWords.has(entry.normWord)) {
            matches.push(entry);
            if (matches.length >= collectCap) break;
          }
        }
        bits ^= lsb;
      }
      if (matches.length >= collectCap) break;
    }

    if (matches.length <= 1) return matches;
    rng.shuffle(matches);
    if (maxTier <= 2 && matches.length > maxCandidates) {
      matches.sort((a, b) => a.tier - b.tier);
    }
    return matches.length > maxCandidates ? matches.slice(0, maxCandidates) : matches;
  }

  pickKeyword(
    availableLetters: Map<string, number>,
    usedNormWords: Set<string>,
    rng: SeededRandom,
  ): LexiconEntry | null {
    const pleasantMatches = PLEASANT_KEYWORDS.filter((kw) => {
      const norm = RussianAlphabet.cleanLettersOnly(kw, false);
      return !usedNormWords.has(norm) && this.canFormWord(norm, availableLetters);
    });
    if (pleasantMatches.length > 0) {
      const chosen = pleasantMatches[rng.nextInt(pleasantMatches.length)];
      const norm = RussianAlphabet.cleanLettersOnly(chosen, false);
      return { word: chosen, normWord: norm, tier: 1, clues: ['Ключевое слово'] };
    }

    const candidates: LexiconEntry[] = [];
    const lengths1 = rng.shuffle([6, 7, 8, 9]);
    for (const len of lengths1) {
      const bucket = this.buckets.get(len);
      if (!bucket || bucket.count === 0) continue;
      const start = rng.nextInt(bucket.count);
      for (let offset = 0; offset < bucket.count; offset++) {
        const entry = bucket.entries[(start + offset) % bucket.count];
        if (entry.tier > 1) continue;
        if (usedNormWords.has(entry.normWord)) continue;
        if (this.canFormWord(entry.normWord, availableLetters)) {
          candidates.push(entry);
          if (candidates.length >= 40) break;
        }
      }
      if (candidates.length >= 40) break;
    }

    if (candidates.length === 0) {
      const lengths2 = rng.shuffle([5, 6, 7, 8]);
      for (const len of lengths2) {
        const bucket = this.buckets.get(len);
        if (!bucket || bucket.count === 0) continue;
        const start = rng.nextInt(bucket.count);
        for (let offset = 0; offset < bucket.count; offset++) {
          const entry = bucket.entries[(start + offset) % bucket.count];
          if (entry.tier > 2) continue;
          if (usedNormWords.has(entry.normWord)) continue;
          if (this.canFormWord(entry.normWord, availableLetters)) {
            candidates.push(entry);
            if (candidates.length >= 25) break;
          }
        }
      }
    }

    return candidates.length === 0 ? null : candidates[rng.nextInt(candidates.length)];
  }

  private canFormWord(word: string, available: Map<string, number>): boolean {
    const needed = new Map<string, number>();
    for (let i = 0; i < word.length; i++) {
      const c = word[i];
      const next = (needed.get(c) ?? 0) + 1;
      if (next > (available.get(c) ?? 0)) return false;
      needed.set(c, next);
    }
    return true;
  }

  static maxTierFor(difficulty: PuzzleDifficulty): number {
    return DIFFICULTY_META[difficulty].tier;
  }

  static fromTsvText(tsvText: string): LexiconIndex {
    const entries: LexiconEntry[] = [];
    const seenNorm = new Set<string>();
    const lines = tsvText.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const word = parts[0].trim().toUpperCase();
      const tierRaw = Number.parseInt(parts[1].trim(), 10);
      const tier = Number.isFinite(tierRaw) ? Math.max(1, Math.min(3, tierRaw)) : 2;
      const clues = parts[2]
        .split('|')
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      if (word.length < 2 || word.length > 14 || clues.length === 0) continue;

      let validChars = true;
      for (let k = 0; k < word.length; k++) {
        if (!RussianAlphabet.isRussianLetter(word[k])) {
          validChars = false;
          break;
        }
      }
      if (!validChars) continue;

      const norm = RussianAlphabet.cleanLettersOnly(word, false);
      if (norm.length !== word.length || seenNorm.has(norm)) continue;
      seenNorm.add(norm);
      entries.push({ word, normWord: norm, tier, clues });
    }

    return new LexiconIndex(entries);
  }
}
