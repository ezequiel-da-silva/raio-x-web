import type { AnalysisResult, ConsolidatedBlueprint } from "@/lib/ai/schema";
import type { CaptureTile } from "@/lib/capture/tiles";
import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";
import type {
  AccessibilityReport,
  CaptureChunkCookie,
  CaptureInfo,
  DomNodeSummary,
  PageAssets,
} from "@/lib/scraper/browser";

export type SavedAnalysisMode = "fold" | "full" | "upload";

export interface SavedAnalysis {
  id: string;
  createdAt: string;
  url: string;
  title: string;
  mode: SavedAnalysisMode;
  screenshot: string;
  mimeType?: string;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  /** Imagens únicas das análises salvas antes das faixas. */
  fullPageScreenshot?: string;
  mobileScreenshot?: string;
  assets?: PageAssets;
  captureInfo?: CaptureInfo;
  accessibility?: AccessibilityReport;
  deterministic?: DeterministicAnalysis;
  result: AnalysisResult;
}

/** Análise em que o Redesign, ou alguma parte dele, ficou pendente. */
export function isPartialAnalysis(
  result: Pick<AnalysisResult, "redesign_hero" | "redesign_parts">
): boolean {
  return (
    !result.redesign_hero.html_tailwind.trim() ||
    Boolean(result.redesign_parts?.some((part) => !part.html.trim()))
  );
}

export type SaveAnalysisInput = Omit<SavedAnalysis, "id" | "createdAt"> & {
  id?: string;
  createdAt?: string;
};

/**
 * Captura do modo Completa salva antes da IA, lote a lote. Se a aba fechar no meio da captura ou
 * da análise, o rascunho continua no navegador e pode ser retomado de onde parou.
 */
export interface CaptureDraft {
  id: string;
  url: string;
  finalUrl: string;
  title: string;
  stage: "capturing" | "captured";
  screenshot: string;
  desktopTiles: CaptureTile[];
  mobileTiles: CaptureTile[];
  desktopHeight: number;
  mobileHeight: number;
  totalHeight: number;
  mobileTotalHeight: number;
  desktopComplete: boolean;
  mobileComplete: boolean;
  signature?: string;
  mobileSignature?: string;
  cookies?: CaptureChunkCookie[];
  mobileCookies?: CaptureChunkCookie[];
  assets?: PageAssets;
  domTree?: DomNodeSummary[];
  accessibility?: AccessibilityReport;
  pageBackground?: string;
  loadedFonts?: string[];
  warning?: { code: string; message: string };
  createdAt: string;
  updatedAt: string;
}

export interface SavedBlueprint {
  pairKey: string;
  analysisAId: string;
  analysisBId: string;
  blueprint: ConsolidatedBlueprint;
  modelUsed: string | null;
  createdAt: string;
}

const DB_NAME = "raiox_web_db";
const DB_VERSION = 3;
const STORE_NAME = "analyses";
const BLUEPRINTS_STORE_NAME = "blueprints";
const CAPTURE_DRAFTS_STORE_NAME = "capture_drafts";
const MAX_STORED_ANALYSES = 30;

function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

export function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `raiox-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error("IndexedDB não está disponível neste ambiente."));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(BLUEPRINTS_STORE_NAME)) {
        db.createObjectStore(BLUEPRINTS_STORE_NAME, { keyPath: "pairKey" });
      }
      if (!db.objectStoreNames.contains(CAPTURE_DRAFTS_STORE_NAME)) {
        db.createObjectStore(CAPTURE_DRAFTS_STORE_NAME, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Falha ao abrir banco local IndexedDB."));
  });
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
  storeName: string = STORE_NAME
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const request = executor(store);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error("Erro na operação do IndexedDB."));

        tx.oncomplete = () => db.close();
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Transação do IndexedDB abortada."));
        };
      })
  );
}

export async function listAnalyses(): Promise<SavedAnalysis[]> {
  if (!isIndexedDbAvailable()) return [];

  try {
    const items = await runTransaction<SavedAnalysis[]>("readonly", (store) =>
      store.getAll()
    );
    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export async function getAnalysisById(id: string): Promise<SavedAnalysis | null> {
  if (!isIndexedDbAvailable()) return null;

  try {
    const item = await runTransaction<SavedAnalysis | undefined>(
      "readonly",
      (store) => store.get(id)
    );
    return item ?? null;
  } catch {
    return null;
  }
}

export async function saveAnalysis(
  input: SaveAnalysisInput
): Promise<SavedAnalysis | null> {
  if (!isIndexedDbAvailable()) return null;

  const entry: SavedAnalysis = {
    ...input,
    id: input.id || generateId(),
    createdAt: input.createdAt || new Date().toISOString(),
  };

  try {
    await runTransaction("readwrite", (store) => store.put(entry));

    // Retenção automática: mantém apenas as últimas MAX_STORED_ANALYSES análises
    const all = await listAnalyses();
    if (all.length > MAX_STORED_ANALYSES) {
      const toDelete = all.slice(MAX_STORED_ANALYSES);
      await Promise.all(toDelete.map((old) => deleteAnalysis(old.id)));
    }

    return entry;
  } catch {
    return null;
  }
}

/**
 * Atualiza só o resultado de um item existente. Retorna false se ele foi excluído: leitura e
 * escrita ficam na mesma transação para que uma exclusão simultânea não seja desfeita.
 */
export async function updateAnalysisResult(
  id: string,
  result: AnalysisResult
): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;

  try {
    const db = await openDatabase();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(id) as IDBRequest<SavedAnalysis | undefined>;
      let wasFound = false;

      request.onsuccess = () => {
        if (!request.result) return;
        wasFound = true;
        store.put({ ...request.result, result });
      };
      tx.oncomplete = () => {
        db.close();
        resolve(wasFound);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("Transação do IndexedDB abortada."));
      };
    });
  } catch {
    return false;
  }
}

export async function deleteAnalysis(id: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;

  try {
    await runTransaction("readwrite", (store) => store.delete(id));
  } catch {
    // Ignora falhas silenciosamente
  }
}

export async function saveCaptureDraft(
  draft: Omit<CaptureDraft, "id" | "createdAt" | "updatedAt"> & {
    id?: string;
    createdAt?: string;
  }
): Promise<CaptureDraft | null> {
  if (!isIndexedDbAvailable()) return null;
  const entry: CaptureDraft = {
    ...draft,
    id: draft.id || generateId(),
    createdAt: draft.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  try {
    await runTransaction("readwrite", (store) => store.put(entry), CAPTURE_DRAFTS_STORE_NAME);
    return entry;
  } catch {
    return null;
  }
}

export async function getLatestCaptureDraft(): Promise<CaptureDraft | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const drafts = await runTransaction<CaptureDraft[]>(
      "readonly",
      (store) => store.getAll(),
      CAPTURE_DRAFTS_STORE_NAME
    );
    return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  } catch {
    return null;
  }
}

export async function deleteCaptureDraft(id: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    await runTransaction("readwrite", (store) => store.delete(id), CAPTURE_DRAFTS_STORE_NAME);
  } catch {
    // Ignora falhas silenciosamente
  }
}

export async function clearHistory(): Promise<void> {
  if (!isIndexedDbAvailable()) return;

  try {
    await runTransaction("readwrite", (store) => store.clear(), STORE_NAME);
    await runTransaction("readwrite", (store) => store.clear(), BLUEPRINTS_STORE_NAME);
    await runTransaction("readwrite", (store) => store.clear(), CAPTURE_DRAFTS_STORE_NAME);
  } catch {
    // Ignora falhas silenciosamente
  }
}

export async function getSavedBlueprint(
  analysisAId: string,
  analysisBId: string
): Promise<SavedBlueprint | null> {
  if (!isIndexedDbAvailable()) return null;

  const pairKey = `${analysisAId}::${analysisBId}`;
  try {
    const item = await runTransaction<SavedBlueprint | undefined>(
      "readonly",
      (store) => store.get(pairKey),
      BLUEPRINTS_STORE_NAME
    );
    return item ?? null;
  } catch {
    return null;
  }
}

export async function saveBlueprint(
  analysisAId: string,
  analysisBId: string,
  blueprint: ConsolidatedBlueprint,
  modelUsed: string | null
): Promise<SavedBlueprint | null> {
  if (!isIndexedDbAvailable()) return null;

  const entry: SavedBlueprint = {
    pairKey: `${analysisAId}::${analysisBId}`,
    analysisAId,
    analysisBId,
    blueprint,
    modelUsed,
    createdAt: new Date().toISOString(),
  };

  try {
    await runTransaction(
      "readwrite",
      (store) => store.put(entry),
      BLUEPRINTS_STORE_NAME
    );
    return entry;
  } catch {
    return null;
  }
}
