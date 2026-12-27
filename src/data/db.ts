export interface CustomPuzzleRecord {
  id: string;
  title: string;
  packId: string;
  width: number;
  height: number;
  difficulty: string;
  source: string;
  createdAtEpochMs: number;
  puzzleJson: string;
}

export interface PuzzleProgressRecord {
  puzzleId: string;
  entriesJson: string;
  revealedCellsJson: string;
  filledCount: number;
  totalLetterCount: number;
  elapsedSeconds: number;
  hintsUsed: number;
  isSolved: boolean;
  solvedAtEpochMs: number | null;
  updatedAtEpochMs: number;
  sizeLabel: string;
}

const DB_NAME = 'scanwords_pwa_db';
const DB_VERSION = 1;
const STORE_CUSTOM = 'custom_puzzles';
const STORE_PROGRESS = 'puzzle_progress';

/**
 * Pure browser IndexedDB storage mirroring ScanwordDbHelper.kt tables 1:1.
 * Includes an automatic in-memory fallback if IndexedDB is blocked.
 */
export class ScanwordDb {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly memCustom = new Map<string, CustomPuzzleRecord>();
  private readonly memProgress = new Map<string, PuzzleProgressRecord>();

  private open(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_CUSTOM)) {
            db.createObjectStore(STORE_CUSTOM, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
            db.createObjectStore(STORE_PROGRESS, { keyPath: 'puzzleId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async getAllCustomPuzzles(): Promise<CustomPuzzleRecord[]> {
    const db = await this.open();
    if (!db) {
      return Array.from(this.memCustom.values()).sort(
        (a, b) => b.createdAtEpochMs - a.createdAtEpochMs,
      );
    }
    const items = await this.readAll<CustomPuzzleRecord>(db, STORE_CUSTOM);
    return items.sort((a, b) => b.createdAtEpochMs - a.createdAtEpochMs);
  }

  async getCustomPuzzleById(id: string): Promise<CustomPuzzleRecord | null> {
    const db = await this.open();
    if (!db) return this.memCustom.get(id) ?? null;
    return this.readOne<CustomPuzzleRecord>(db, STORE_CUSTOM, id);
  }

  async upsertCustomPuzzle(rec: CustomPuzzleRecord): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memCustom.set(rec.id, rec);
      return;
    }
    await this.writeOne(db, STORE_CUSTOM, rec);
  }

  async deleteCustomPuzzle(id: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memCustom.delete(id);
      return;
    }
    await this.deleteOne(db, STORE_CUSTOM, id);
  }

  async getAllProgress(): Promise<PuzzleProgressRecord[]> {
    const db = await this.open();
    if (!db) {
      return Array.from(this.memProgress.values()).sort(
        (a, b) => b.updatedAtEpochMs - a.updatedAtEpochMs,
      );
    }
    const items = await this.readAll<PuzzleProgressRecord>(db, STORE_PROGRESS);
    return items.sort((a, b) => b.updatedAtEpochMs - a.updatedAtEpochMs);
  }

  async getProgressById(puzzleId: string): Promise<PuzzleProgressRecord | null> {
    const db = await this.open();
    if (!db) return this.memProgress.get(puzzleId) ?? null;
    return this.readOne<PuzzleProgressRecord>(db, STORE_PROGRESS, puzzleId);
  }

  async upsertProgress(rec: PuzzleProgressRecord): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memProgress.set(rec.puzzleId, rec);
      return;
    }
    await this.writeOne(db, STORE_PROGRESS, rec);
  }

  async deleteProgress(puzzleId: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memProgress.delete(puzzleId);
      return;
    }
    await this.deleteOne(db, STORE_PROGRESS, puzzleId);
  }

  private readAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  private readOne<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  private writeOne<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private deleteOne(db: IDBDatabase, storeName: string, key: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
