import { ScanwordCodec } from '../core/codec';
import type { ProgressPersistencePort } from '../core/gameController';
import { type GenerationConfig, type GenerationOutcome, ScanwordGenerator } from '../core/generator';
import type { GeneratorWorkerRequest, GeneratorWorkerResponse } from '../core/generator.worker';
import { LexiconIndex } from '../core/lexiconIndex';
import {
  type PuzzleProgressSnapshot,
  ScanwordBoard,
  type ScanwordPack,
  type ScanwordPuzzle,
} from '../core/models';
import { ScanwordValidator } from '../core/validator';
import { type PuzzleProgressRecord, ScanwordDb } from './db';

export interface ImportSummary {
  importedPuzzlesCount: number;
  importedProgressCount: number;
  skippedInvalidCount: number;
  firstPuzzleId: string | null;
  messageRu: string;
}

export interface UserStatistics {
  totalSolved: number;
  solvedWithoutHints: number;
  totalInProgress: number;
  totalElapsedSeconds: number;
  currentStreakDays: number;
  avgSecondsBySize: Map<string, number>;
}

export interface RepositorySnapshot {
  starterPacks: ScanwordPack[];
  customPuzzles: ScanwordPuzzle[];
  progressMap: Map<string, PuzzleProgressRecord>;
  statistics: UserStatistics;
}

const FALLBACK_PACK_FILES = [
  '01_mini_warmup.scw.json',
  '02_classic_paper.scw.json',
  '03_large_tablet.scw.json',
  '04_giant_erudite.scw.json',
];

function localDateKey(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class ScanwordRepository implements ProgressPersistencePort {
  private readonly db: ScanwordDb;
  private cachedStarterPacks: ScanwordPack[] | null = null;
  private fallbackLexicon: LexiconIndex | null = null;
  private worker: Worker | null = null;
  private workerSeq = 0;
  private readonly pendingWorker = new Map<
    number,
    { resolve: (val: GeneratorWorkerResponse) => void; reject: (err: Error) => void }
  >();

  private _snapshot: RepositorySnapshot = {
    starterPacks: [],
    customPuzzles: [],
    progressMap: new Map(),
    statistics: {
      totalSolved: 0,
      solvedWithoutHints: 0,
      totalInProgress: 0,
      totalElapsedSeconds: 0,
      currentStreakDays: 0,
      avgSecondsBySize: new Map(),
    },
  };
  private readonly listeners = new Set<(snap: RepositorySnapshot) => void>();

  constructor(db = new ScanwordDb()) {
    this.db = db;
  }

  get snapshot(): RepositorySnapshot {
    return this._snapshot;
  }

  subscribe(listener: (snap: RepositorySnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this._snapshot);
    return () => this.listeners.delete(listener);
  }

  private emit(patch: Partial<RepositorySnapshot>): void {
    this._snapshot = { ...this._snapshot, ...patch };
    for (const l of this.listeners) {
      l(this._snapshot);
    }
  }

  async initialize(): Promise<void> {
    const [packs] = await Promise.all([this.getStarterPacks(), this.refreshFromDb()]);
    this.emit({ starterPacks: packs });
  }

  async refreshFromDb(): Promise<void> {
    const customRecs = await this.db.getAllCustomPuzzles();
    const customPuzzles: ScanwordPuzzle[] = [];
    for (const rec of customRecs) {
      try {
        customPuzzles.push(ScanwordCodec.decodePuzzle(rec.puzzleJson));
      } catch {
        // Ignore corrupted record
      }
    }
    const progressList = await this.db.getAllProgress();
    const progressMap = new Map<string, PuzzleProgressRecord>();
    for (const p of progressList) {
      progressMap.set(p.puzzleId, p);
    }
    this.emit({
      customPuzzles,
      progressMap,
      statistics: this.computeStatistics(progressList),
    });
  }

  async getStarterPacks(): Promise<ScanwordPack[]> {
    if (this.cachedStarterPacks) return this.cachedStarterPacks;

    let files = FALLBACK_PACK_FILES;
    try {
      const idxRes = await fetch('./assets/packs/index.json');
      if (idxRes.ok) {
        const parsed = (await idxRes.json()) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          files = parsed.filter((x): x is string => typeof x === 'string');
        }
      }
    } catch {
      // Use fallback pack list
    }

    const packs: ScanwordPack[] = [];
    const responses = await Promise.all(
      files.map(async (fileName) => {
        try {
          const res = await fetch(`./assets/packs/${fileName}`);
          if (!res.ok) return null;
          const raw = await res.text();
          return ScanwordCodec.decodePack(raw);
        } catch {
          return null;
        }
      }),
    );
    for (const p of responses) {
      if (p) packs.push(p);
    }
    this.cachedStarterPacks = packs;
    return packs;
  }

  async findPuzzleById(puzzleId: string): Promise<ScanwordPuzzle | null> {
    const custom = await this.db.getCustomPuzzleById(puzzleId);
    if (custom) {
      try {
        return ScanwordCodec.decodePuzzle(custom.puzzleJson);
      } catch {
        // fall through
      }
    }
    const packs = await this.getStarterPacks();
    for (const pack of packs) {
      const found = pack.puzzles.find((p) => p.id === puzzleId);
      if (found) return found;
    }
    return null;
  }

  async loadProgress(puzzleId: string): Promise<PuzzleProgressSnapshot | null> {
    const rec = await this.db.getProgressById(puzzleId);
    return rec ? this.recordToSnapshot(rec) : null;
  }

  async saveProgress(
    puzzle: ScanwordPuzzle,
    totalLetterCount: number,
    snapshot: PuzzleProgressSnapshot,
  ): Promise<void> {
    const record: PuzzleProgressRecord = {
      puzzleId: snapshot.puzzleId,
      entriesJson: JSON.stringify(snapshot.entries),
      revealedCellsJson: JSON.stringify(snapshot.revealedCells),
      filledCount: Object.keys(snapshot.entries).length,
      totalLetterCount,
      elapsedSeconds: snapshot.elapsedSeconds,
      hintsUsed: snapshot.hintsUsed,
      isSolved: snapshot.isSolved,
      solvedAtEpochMs: snapshot.solvedAtEpochMs,
      updatedAtEpochMs: snapshot.updatedAtEpochMs,
      sizeLabel: `${puzzle.width}×${puzzle.height}`,
    };
    await this.db.upsertProgress(record);
    const progressList = await this.db.getAllProgress();
    const progressMap = new Map<string, PuzzleProgressRecord>();
    for (const p of progressList) progressMap.set(p.puzzleId, p);
    this.emit({
      progressMap,
      statistics: this.computeStatistics(progressList),
    });
  }

  async deleteCustomPuzzle(puzzleId: string): Promise<void> {
    await this.db.deleteCustomPuzzle(puzzleId);
    await this.db.deleteProgress(puzzleId);
    await this.refreshFromDb();
  }

  async getLexiconWordCount(): Promise<number> {
    try {
      const resp = await this.callWorker({
        id: ++this.workerSeq,
        type: 'wordCount',
        lexiconUrl: this.resolveLexiconUrl(),
      });
      if (resp.ok && resp.type === 'wordCount') return resp.count;
    } catch {
      // Fallback to main thread
    }
    const lex = await this.loadFallbackLexicon();
    return lex.totalWords;
  }

  async generateAndSavePuzzle(config: GenerationConfig): Promise<GenerationOutcome> {
    let outcome: GenerationOutcome;
    try {
      const resp = await this.callWorker({
        id: ++this.workerSeq,
        type: 'generate',
        lexiconUrl: this.resolveLexiconUrl(),
        config,
      });
      if (!resp.ok || resp.type !== 'generate') {
        throw new Error(resp.ok ? 'Некорректный ответ генератора' : resp.error);
      }
      outcome = resp.outcome;
    } catch {
      const lex = await this.loadFallbackLexicon();
      outcome = new ScanwordGenerator(lex).generate(config);
    }

    await this.saveCustomPuzzle(outcome.puzzle, 'GENERATED');
    return outcome;
  }

  async saveCustomPuzzle(puzzle: ScanwordPuzzle, source: string): Promise<void> {
    await this.db.upsertCustomPuzzle({
      id: puzzle.id,
      title: puzzle.title,
      packId: puzzle.packId,
      width: puzzle.width,
      height: puzzle.height,
      difficulty: puzzle.difficulty,
      source,
      createdAtEpochMs: Date.now(),
      puzzleJson: ScanwordCodec.encodePuzzle(puzzle, false),
    });
    await this.refreshFromDb();
  }

  async exportBackupJson(): Promise<string> {
    const customRecs = await this.db.getAllCustomPuzzles();
    const customPuzzles: ScanwordPuzzle[] = [];
    for (const r of customRecs) {
      try {
        customPuzzles.push(ScanwordCodec.decodePuzzle(r.puzzleJson));
      } catch {
        // skip
      }
    }
    const progress = (await this.db.getAllProgress()).map((r) => this.recordToSnapshot(r));
    return ScanwordCodec.encodeBackup({
      schemaVersion: 1,
      exportedAtEpochMs: Date.now(),
      customPuzzles,
      progress,
    });
  }

  async importFromJson(rawJson: string): Promise<ImportSummary> {
    const doc = ScanwordCodec.decodeImportedDocument(rawJson);
    let importedPuzzles = 0;
    let importedProgress = 0;
    let skipped = 0;
    let firstId: string | null = null;

    const storeIfValid = async (p: ScanwordPuzzle, source: string) => {
      if (ScanwordValidator.validate(p).isValid) {
        await this.db.upsertCustomPuzzle({
          id: p.id,
          title: p.title,
          packId: p.packId,
          width: p.width,
          height: p.height,
          difficulty: p.difficulty,
          source,
          createdAtEpochMs: Date.now(),
          puzzleJson: ScanwordCodec.encodePuzzle(p, false),
        });
        if (!firstId) firstId = p.id;
        importedPuzzles++;
      } else {
        skipped++;
      }
    };

    if (doc.kind === 'single') {
      await storeIfValid(doc.puzzle, 'IMPORTED');
    } else if (doc.kind === 'pack') {
      for (const p of doc.pack.puzzles) {
        await storeIfValid(p, 'IMPORTED');
      }
    } else if (doc.kind === 'backup') {
      for (const p of doc.backup.customPuzzles) {
        await storeIfValid(p, 'IMPORTED');
      }
      for (const snap of doc.backup.progress) {
        if (!snap.puzzleId || snap.puzzleId.trim().length === 0) {
          skipped++;
          continue;
        }
        const puzzle = await this.findPuzzleById(snap.puzzleId);
        const totalLetters = puzzle
          ? ScanwordBoard.fromPuzzle(puzzle).letterCount
          : Object.keys(snap.entries).length;
        const sizeLabel = puzzle ? `${puzzle.width}×${puzzle.height}` : '—';
        await this.db.upsertProgress({
          puzzleId: snap.puzzleId,
          entriesJson: JSON.stringify(snap.entries),
          revealedCellsJson: JSON.stringify(snap.revealedCells),
          filledCount: Object.keys(snap.entries).length,
          totalLetterCount: totalLetters,
          elapsedSeconds: snap.elapsedSeconds,
          hintsUsed: snap.hintsUsed,
          isSolved: snap.isSolved,
          solvedAtEpochMs: snap.solvedAtEpochMs,
          updatedAtEpochMs: snap.updatedAtEpochMs,
          sizeLabel,
        });
        importedProgress++;
      }
    }

    await this.refreshFromDb();

    const parts: string[] = [];
    if (importedPuzzles > 0) parts.push(`Импортировано сканвордов: ${importedPuzzles}.`);
    if (importedProgress > 0) parts.push(`Восстановлено записей прогресса: ${importedProgress}.`);
    if (skipped > 0) parts.push(`Пропущено некорректных: ${skipped}.`);
    if (parts.length === 0) parts.push('Не найдено корректных данных для импорта.');

    return {
      importedPuzzlesCount: importedPuzzles,
      importedProgressCount: importedProgress,
      skippedInvalidCount: skipped,
      firstPuzzleId: firstId,
      messageRu: parts.join(' '),
    };
  }

  private resolveLexiconUrl(): string {
    return new URL('./assets/lexicon/ru_scanwords_v1.tsv', window.location.href).href;
  }

  private async loadFallbackLexicon(): Promise<LexiconIndex> {
    if (this.fallbackLexicon) return this.fallbackLexicon;
    const res = await fetch(this.resolveLexiconUrl());
    if (!res.ok) throw new Error(`Не удалось загрузить словарь (${res.status})`);
    const text = await res.text();
    this.fallbackLexicon = LexiconIndex.fromTsvText(text);
    return this.fallbackLexicon;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('../core/generator.worker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent<GeneratorWorkerResponse>) => {
      const resp = event.data;
      const pending = this.pendingWorker.get(resp.id);
      if (pending) {
        this.pendingWorker.delete(resp.id);
        pending.resolve(resp);
      }
    };
    w.onerror = (event) => {
      const err = new Error(event.message || 'Ошибка Web Worker генератора');
      for (const pending of this.pendingWorker.values()) {
        pending.reject(err);
      }
      this.pendingWorker.clear();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private callWorker(req: GeneratorWorkerRequest): Promise<GeneratorWorkerResponse> {
    return new Promise((resolve, reject) => {
      try {
        const w = this.ensureWorker();
        this.pendingWorker.set(req.id, { resolve, reject });
        w.postMessage(req);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private recordToSnapshot(rec: PuzzleProgressRecord): PuzzleProgressSnapshot {
    let entries: Record<string, string> = {};
    let revealedCells: string[] = [];
    try {
      entries = JSON.parse(rec.entriesJson) as Record<string, string>;
    } catch {
      entries = {};
    }
    try {
      revealedCells = JSON.parse(rec.revealedCellsJson) as string[];
    } catch {
      revealedCells = [];
    }
    return {
      puzzleId: rec.puzzleId,
      entries,
      revealedCells,
      elapsedSeconds: rec.elapsedSeconds,
      hintsUsed: rec.hintsUsed,
      isSolved: rec.isSolved,
      solvedAtEpochMs: rec.solvedAtEpochMs,
      updatedAtEpochMs: rec.updatedAtEpochMs,
    };
  }

  private computeStatistics(items: PuzzleProgressRecord[]): UserStatistics {
    const solved = items.filter((i) => i.isSolved);
    const inProgress = items.filter((i) => !i.isSolved && i.filledCount > 0).length;
    const withoutHints = solved.filter((i) => i.hintsUsed === 0).length;
    let totalElapsedSeconds = 0;
    for (const i of items) totalElapsedSeconds += i.elapsedSeconds;

    const solvedDates = new Set<string>();
    for (const s of solved) {
      if (s.solvedAtEpochMs != null) {
        solvedDates.add(localDateKey(s.solvedAtEpochMs));
      }
    }

    let currentStreakDays = 0;
    if (solvedDates.size > 0) {
      const cursor = new Date();
      cursor.setHours(12, 0, 0, 0);
      if (!solvedDates.has(localDateKey(cursor.getTime()))) {
        cursor.setDate(cursor.getDate() - 1);
      }
      while (solvedDates.has(localDateKey(cursor.getTime()))) {
        currentStreakDays++;
        cursor.setDate(cursor.getDate() - 1);
      }
    }

    const sums = new Map<string, { total: number; count: number }>();
    for (const s of solved) {
      if (s.elapsedSeconds <= 0) continue;
      const acc = sums.get(s.sizeLabel) ?? { total: 0, count: 0 };
      acc.total += s.elapsedSeconds;
      acc.count++;
      sums.set(s.sizeLabel, acc);
    }
    const avgSecondsBySize = new Map<string, number>();
    for (const [k, v] of sums.entries()) {
      avgSecondsBySize.set(k, Math.floor(v.total / v.count));
    }

    return {
      totalSolved: solved.length,
      solvedWithoutHints: withoutHints,
      totalInProgress: inProgress,
      totalElapsedSeconds,
      currentStreakDays,
      avgSecondsBySize,
    };
  }
}
