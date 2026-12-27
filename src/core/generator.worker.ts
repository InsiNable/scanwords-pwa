import { type GenerationConfig, type GenerationOutcome, ScanwordGenerator } from './generator';
import { LexiconIndex } from './lexiconIndex';

export type GeneratorWorkerRequest =
  | { id: number; type: 'wordCount'; lexiconUrl: string }
  | { id: number; type: 'generate'; lexiconUrl: string; config: GenerationConfig };

export type GeneratorWorkerResponse =
  | { id: number; ok: true; type: 'wordCount'; count: number }
  | { id: number; ok: true; type: 'generate'; outcome: GenerationOutcome }
  | { id: number; ok: false; error: string };

let cachedLexicon: LexiconIndex | null = null;
let loadingPromise: Promise<LexiconIndex> | null = null;

async function ensureLexicon(lexiconUrl: string): Promise<LexiconIndex> {
  if (cachedLexicon) return cachedLexicon;
  if (!loadingPromise) {
    loadingPromise = fetch(lexiconUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Не удалось загрузить словарь (${res.status})`);
        return res.text();
      })
      .then((tsv) => {
        const index = LexiconIndex.fromTsvText(tsv);
        cachedLexicon = index;
        return index;
      })
      .catch((err) => {
        loadingPromise = null;
        throw err;
      });
  }
  return loadingPromise;
}

self.onmessage = async (event: MessageEvent<GeneratorWorkerRequest>) => {
  const req = event.data;
  try {
    const lexicon = await ensureLexicon(req.lexiconUrl);
    if (req.type === 'wordCount') {
      const resp: GeneratorWorkerResponse = {
        id: req.id,
        ok: true,
        type: 'wordCount',
        count: lexicon.totalWords,
      };
      self.postMessage(resp);
    } else if (req.type === 'generate') {
      const generator = new ScanwordGenerator(lexicon);
      const outcome = generator.generate(req.config);
      const resp: GeneratorWorkerResponse = {
        id: req.id,
        ok: true,
        type: 'generate',
        outcome,
      };
      self.postMessage(resp);
    }
  } catch (err) {
    const resp: GeneratorWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
