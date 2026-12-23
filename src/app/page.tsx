"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import {
  ScanSearch,
  Palette,
  LayoutTemplate,
  Activity,
  Wand2,
  ExternalLink,
  AlertTriangle,
  Loader2,
  ImagePlus,
  History,
  Download,
} from "lucide-react";
import type { AnalysisResult } from "@/lib/ai/schema";
import { getActionText } from "@/lib/ai/actions";
import { shrinkTilesForRequest } from "@/lib/capture/shrink";
import { toTiles, type CaptureTile } from "@/lib/capture/tiles";
import {
  runDeterministicAnalysis,
  type DeterministicAnalysis,
} from "@/lib/analyzer/deterministic";
import type {
  AccessibilityReport,
  CaptureChunkCookie,
  CaptureInfo,
  DomNodeSummary,
  PageAssets,
  ScrapeResult,
} from "@/lib/scraper/browser";
import {
  clearHistory,
  deleteAnalysis,
  deleteCaptureDraft,
  generateId,
  getLatestCaptureDraft,
  listAnalyses,
  saveAnalysis,
  saveCaptureDraft,
  updateAnalysisResult,
  type CaptureDraft,
  type SavedAnalysis,
} from "@/lib/storage/history";
import { getRedesignParts } from "@/lib/redesign/parts";
import { useRedesignQueue, type RedesignQueueStatus } from "@/hooks/useRedesignQueue";
import {
  UrlInputBar,
  type AnalysisMode,
  type AnalysisStage,
} from "@/components/UrlInputBar";
import { HistoryDrawer, type UndoNotice } from "@/components/HistoryDrawer";
import { CaptureImage } from "@/components/CaptureImage";
import { CompareView } from "@/components/CompareView";
import { VisualDnaTab } from "@/components/tabs/VisualDnaTab";
import { WireframeTab } from "@/components/tabs/WireframeTab";
import { UxAuditTab } from "@/components/tabs/UxAuditTab";
import { RedesignTab } from "@/components/tabs/RedesignTab";

interface CaptureChunkResponse {
  tiles: CaptureTile[];
  capturedEnd: number;
  totalHeight: number;
  isComplete: boolean;
  signature: string;
  cookies: CaptureChunkCookie[];
  finalUrl: string;
  title: string;
  screenshotBase64?: string;
  assets?: PageAssets;
  domTree?: DomNodeSummary[];
  accessibility?: AccessibilityReport;
  pageBackground?: string;
  loadedFonts?: string[];
  warning?: { code: string; message: string };
}

type TabId = "visual_dna" | "wireframe" | "ux_audit" | "redesign";

interface ScreenshotPayload {
  screenshot: string;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  assets?: PageAssets;
  captureInfo?: CaptureInfo;
  accessibility?: AccessibilityReport;
  mimeType?: string;
  title: string;
  finalUrl: string;
  warning?: {
    code: string;
    message: string;
  };
}

const TABS: { id: TabId; label: string; shortLabel: string; icon: typeof Palette }[] = [
  { id: "redesign", label: "Redesign", shortLabel: "Redesign", icon: Wand2 },
  { id: "visual_dna", label: "DNA Visual", shortLabel: "DNA", icon: Palette },
  { id: "wireframe", label: "Wireframe", shortLabel: "Wireframe", icon: LayoutTemplate },
  { id: "ux_audit", label: "Auditoria UX", shortLabel: "Auditoria", icon: Activity },
];

const UNDO_NOTICE_MS = 8_000;

/** Texto para leitores de tela. A contagem regressiva fica de fora para não repetir a cada segundo. */
function describeQueueStatus(status: RedesignQueueStatus): string {
  switch (status.kind) {
    case "generating":
      return `Gerando parte ${status.partNumber} de ${status.total} do Redesign: ${status.label}.`;
    case "waiting":
      return `Limite por minuto do Gemini atingido. O Redesign continua em cerca de ${status.waitSeconds} segundos.`;
    case "stopped":
      return `Redesign interrompido. ${status.reason}`;
    case "done":
      return `Redesign completo: ${status.total} de ${status.total} partes prontas.`;
    case "idle":
      return "";
  }
}

function draftCaptureInfo(draft: CaptureDraft): CaptureInfo | undefined {
  if (!draft.totalHeight && !draft.desktopHeight) return undefined;
  const total = Math.max(draft.totalHeight, draft.desktopHeight, 1);
  const info: CaptureInfo = {
    isPartialCapture: total > draft.desktopHeight + 40,
    capturedPct: Math.min(
      100,
      Math.max(1, Math.round((draft.desktopHeight / total) * 100))
    ),
    capturedHeight: draft.desktopHeight,
    totalHeight: total,
  };
  if (draft.mobileTotalHeight > draft.mobileHeight + 40) {
    info.mobileCapturedPct = Math.min(
      100,
      Math.max(1, Math.round((draft.mobileHeight / Math.max(1, draft.mobileTotalHeight)) * 100))
    );
  }
  return info;
}

function draftToScreenshot(draft: CaptureDraft): ScreenshotPayload {
  return {
    screenshot: draft.screenshot,
    captureTiles: draft.desktopTiles.length ? draft.desktopTiles : undefined,
    mobileTiles: draft.mobileTiles.length ? draft.mobileTiles : undefined,
    assets: draft.assets,
    captureInfo: draftCaptureInfo(draft),
    accessibility: draft.accessibility,
    title: draft.title,
    finalUrl: draft.finalUrl,
    warning: draft.warning,
  };
}

function applyChunkToDraft(
  draft: CaptureDraft,
  device: "desktop" | "mobile",
  res: CaptureChunkResponse
): CaptureDraft {
  if (device === "desktop") {
    return {
      ...draft,
      desktopTiles: [...draft.desktopTiles, ...res.tiles],
      desktopHeight: res.capturedEnd,
      totalHeight: res.totalHeight,
      signature: res.signature,
      cookies: res.cookies,
      finalUrl: res.finalUrl || draft.finalUrl,
      title: res.title || draft.title,
      screenshot: res.screenshotBase64 || draft.screenshot,
      desktopComplete: res.isComplete,
      assets: res.assets ?? draft.assets,
      domTree: res.domTree ?? draft.domTree,
      accessibility: res.accessibility ?? draft.accessibility,
      pageBackground: res.pageBackground ?? draft.pageBackground,
      loadedFonts: res.loadedFonts ?? draft.loadedFonts,
      warning: res.warning ?? draft.warning,
    };
  }
  return {
    ...draft,
    mobileTiles: [...draft.mobileTiles, ...res.tiles],
    mobileHeight: res.capturedEnd,
    mobileTotalHeight: res.totalHeight,
    mobileSignature: res.signature,
    mobileCookies: res.cookies,
    mobileComplete: res.isComplete,
    finalUrl: res.finalUrl || draft.finalUrl,
    title: res.title || draft.title,
  };
}

function buildSingleAnalysisMarkdown(
  screenshotData: ScreenshotPayload,
  aiResult: AnalysisResult,
  deterministic: DeterministicAnalysis | null
): string {
  const { metadata, visual_dna, wireframe_blocks, ux_audit } = aiResult;
  const lines: string[] = [
    `# Relatório Raio-X Web — ${screenshotData.title || screenshotData.finalUrl}`,
    ``,
    `- **URL:** ${screenshotData.finalUrl}`,
    `- **Nicho:** ${metadata.detected_niche}`,
    `- **Tipo de Página:** ${metadata.page_type}`,
    `- **Tom de Design:** ${metadata.design_tone}`,
    ``,
    `## 1. DNA Visual`,
    ``,
    `- **Consistência Visual:** ${Math.round(visual_dna.consistency_score)} / 100`,
    `- **Resumo:** ${visual_dna.consistency_summary.trim()}`,
    ``,
    `### Paleta Semântica`,
    ``,
    `| Token | Hex |`,
    `| --- | --- |`,
    `| Primary | \`${visual_dna.palette.primary}\` |`,
    `| Secondary | \`${visual_dna.palette.secondary}\` |`,
    `| Surface | \`${visual_dna.palette.surface}\` |`,
    `| Text | \`${visual_dna.palette.text}\` |`,
    `| Accent | \`${visual_dna.palette.accent}\` |`,
    ``,
  ];

  if (deterministic) {
    if (deterministic.fonts.length > 0) {
      lines.push(`- **Fontes Detectadas:** ${deterministic.fonts.map((f) => `\`${f}\``).join(", ")}`);
    }
    if (deterministic.fontSizes.length > 0) {
      lines.push(`- **Escala Tipográfica:** ${deterministic.fontSizes.map((s) => `\`${s}\``).join(", ")}`);
    }
    if (deterministic.borderRadii.length > 0) {
      lines.push(`- **Border Radius:** ${deterministic.borderRadii.map((r) => `\`${r}\``).join(", ")}`);
    }
    lines.push(``);
  }

  lines.push(
    `## 2. Arquitetura da Página (Wireframe)`,
    ``,
    `**Fluxo:** ${wireframe_blocks.map((b) => b.label).join(" → ")}`,
    ``
  );

  wireframe_blocks.forEach((block, idx) => {
    lines.push(
      `### ${String(idx + 1).padStart(2, "0")}. ${block.label} (\`#${block.id}\` · ${block.relative_height.toUpperCase()})`
    );
    lines.push(block.purpose.trim());
    lines.push(``);
  });

  lines.push(
    `## 3. Auditoria UX`,
    ``,
    `- **Hierarquia Visual:** ${Math.round(ux_audit.scores.hierarchy)} / 100`,
    `- **Contraste:** ${Math.round(ux_audit.scores.contrast)} / 100`,
    `- **Clareza:** ${Math.round(ux_audit.scores.clarity)} / 100`,
    ``,
    `### Melhorias Rápidas (Quick Wins)`,
    ``
  );

  ux_audit.quick_wins.forEach((win) => {
    lines.push(`- [ ] ${getActionText(win).trim()}`);
  });

  if (ux_audit.microcopy_suggestions.length > 0) {
    lines.push(
      ``,
      `### Sugestões de Microcopy`,
      ``,
      `| Elemento | Atual | Sugerido | Motivo |`,
      `| --- | --- | --- | --- |`
    );
    ux_audit.microcopy_suggestions.forEach((s) => {
      lines.push(
        `| ${s.element} | ${s.current} | ${s.suggested} | ${s.reason} |`
      );
    });
  }

  return lines.join("\n").trim() + "\n";
}

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<TabId>("redesign");
  const [mode, setMode] = useState<AnalysisMode>("fold");
  const [stage, setStage] = useState<AnalysisStage>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [screenshotData, setScreenshotData] = useState<ScreenshotPayload | null>(null);
  const [deterministic, setDeterministic] = useState<DeterministicAnalysis | null>(null);
  const [aiResult, setAiResult] = useState<AnalysisResult | null>(null);
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [focusedWireframeIndex, setFocusedWireframeIndex] = useState<number | null>(null);

  const handleFocusWireframeSection = useCallback((index: number) => {
    setFocusedWireframeIndex(index);
    setActiveTab("wireframe");
  }, []);

  const handleConsumeWireframeFocus = useCallback(() => {
    setFocusedWireframeIndex(null);
  }, []);

  // Fase 2: Histórico local (IndexedDB) + Modo Comparação
  const [history, setHistory] = useState<SavedAnalysis[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const historyButtonRef = useRef<HTMLButtonElement | null>(null);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [comparePair, setComparePair] = useState<[SavedAnalysis, SavedAnalysis] | null>(
    null
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const bannerFileInputRef = useRef<HTMLInputElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const latestScreenshotRef = useRef<ScreenshotPayload | null>(null);
  const latestDeterministicRef = useRef<DeterministicAnalysis | null>(null);
  const activeRunModeRef = useRef<AnalysisMode>("fold");
  // Item do Histórico da análise em tela: a nova tentativa atualiza o mesmo registro
  const savedEntryRef = useRef<{ id: string; createdAt: string } | null>(null);
  // Resultado mais recente de cada item cujo Redesign avançou nesta sessão. A lista do
  // Histórico pode estar um passo atrás, e um item excluído ainda pode ser restaurado
  const latestResultsRef = useRef(new Map<string, AnalysisResult>());
  const hasFinalEventRef = useRef(false);
  // Captura pronta à espera da análise com IA; guardada até ela terminar, para tentar de novo
  const pendingDomTreeRef = useRef<DomNodeSummary[] | null>(null);
  // Captura em lotes salva no navegador; se a aba fechar, ela pode ser retomada daqui
  const [captureDraft, setCaptureDraft] = useState<CaptureDraft | null>(null);
  const captureDraftRef = useRef<CaptureDraft | null>(null);

  // Incrementa a cada resultado pronto, para rolar até as abas depois da renderização
  const [resultsReadyCount, setResultsReadyCount] = useState(0);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (resultsReadyCount === 0) return;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    resultsRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [resultsReadyCount]);

  const selectTab = useCallback((id: TabId) => {
    const results = resultsRef.current;
    // Com as abas fixas, a nova aba começa do início em vez de herdar a rolagem da anterior
    if (results) {
      const stickyTop = parseFloat(getComputedStyle(results).scrollMarginTop);
      if (results.getBoundingClientRect().top < stickyTop) {
        results.scrollIntoView({ behavior: "instant", block: "start" });
      }
    }
    setActiveTab(id);
  }, []);

  const handleTabKeyDown = (e: KeyboardEvent, index: number) => {
    const nextIndex = {
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      ArrowRight: (index + 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[e.key];
    if (nextIndex === undefined) return;

    e.preventDefault();
    const nextId = TABS[nextIndex].id;
    selectTab(nextId);
    document.getElementById(`tab-${nextId}`)?.focus({ preventScroll: true });
  };

  const [undoNotice, setUndoNotice] = useState<UndoNotice | null>(null);

  useEffect(() => {
    if (!undoNotice) return;
    const timer = setTimeout(() => setUndoNotice(null), UNDO_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [undoNotice]);

  const refreshHistory = useCallback(async () => {
    const items = await listAnalyses();
    setHistory(items);
  }, []);

  useEffect(() => {
    let isCancelled = false;
    listAnalyses().then((items) => {
      if (!isCancelled) setHistory(items);
    });
    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;
    getLatestCaptureDraft().then((draft) => {
      if (isCancelled || !draft) return;
      if (draft.desktopHeight === 0) {
        // Parou antes da primeira imagem: não há o que retomar
        void deleteCaptureDraft(draft.id);
      } else if (!captureDraftRef.current) {
        captureDraftRef.current = draft;
        setCaptureDraft(draft);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, []);

  const isLoading =
    stage === "scraping" ||
    stage === "screenshot" ||
    stage === "deterministic" ||
    stage === "analyzing_ai";

  const {
    status: queueStatus,
    start: startRedesignQueue,
    stop: stopRedesignQueue,
    reset: resetRedesignQueue,
  } = useRedesignQueue();

  const handleCancel = useCallback(() => {
    resetRedesignQueue();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStage("idle");
    setStatusMessage("");
  }, [resetRedesignQueue]);

  const saveCurrentRun = useCallback(
    async (result: AnalysisResult) => {
      const shot = latestScreenshotRef.current;
      // Páginas com aviso de login ou anti-bot não vão para o Histórico
      if (!shot || shot.warning) return;

      const entry = savedEntryRef.current ?? {
        id: generateId(),
        createdAt: new Date().toISOString(),
      };
      savedEntryRef.current = entry;
      await saveAnalysis({
        ...entry,
        url: shot.finalUrl,
        title: shot.title || shot.finalUrl,
        mode: activeRunModeRef.current,
        screenshot: shot.screenshot,
        mimeType: shot.mimeType,
        captureTiles: shot.captureTiles,
        mobileTiles: shot.mobileTiles,
        assets: shot.assets,
        captureInfo: shot.captureInfo,
        accessibility: shot.accessibility,
        deterministic: latestDeterministicRef.current ?? undefined,
        result,
      });
      await refreshHistory();
    },
    [refreshHistory]
  );

  const generateRedesignParts = useCallback(
    (result: AnalysisResult, initialSave?: Promise<void>) => {
      const shot = latestScreenshotRef.current;
      if (!shot) return;
      const savedId = savedEntryRef.current?.id;

      startRedesignQueue({
        result,
        source: {
          url: shot.finalUrl,
          title: shot.title,
          tiles: shot.captureTiles ?? [],
          assets: shot.assets,
          captureInfo: shot.captureInfo,
          deterministic: latestDeterministicRef.current,
        },
        onPartReady: async (updated) => {
          setAiResult(updated);
          if (!savedId) return;
          latestResultsRef.current.set(savedId, updated);
          await initialSave;
          // Não recria o item se ele tiver sido excluído durante a geração
          if (await updateAnalysisResult(savedId, updated)) await refreshHistory();
        },
      });
    },
    [refreshHistory, startRedesignQueue]
  );

  const handleRunFailure = useCallback(
    (message: string) => {
      setStage("error");
      setErrorMessage(message);
      setStatusMessage(message);
      if (latestDeterministicRef.current) {
        setActiveTab("visual_dna");
      }
    },
    []
  );

  const handleSseBlock = useCallback((rawBlock: string) => {
    const lines = rawBlock.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;

    let payload: unknown;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }

    if (eventName === "status") {
      const data = payload as { status?: string; message?: string };
      if (data.status === "scraping") {
        setStage("scraping");
      } else if (data.status === "analyzing_ai") {
        setStage("analyzing_ai");
      }
      if (data.message) setStatusMessage(data.message);
    } else if (eventName === "screenshot") {
      const data = payload as ScreenshotPayload;
      latestScreenshotRef.current = data;
      setScreenshotData(data);
      if (previewScrollRef.current) {
        previewScrollRef.current.scrollTop = 0;
      }
      setStage("screenshot");
      setStatusMessage(
        data.captureTiles?.length
          ? "Captura da página inteira concluída. Extraindo cores e fontes..."
          : "Captura da primeira tela concluída. Extraindo cores e fontes..."
      );
    } else if (eventName === "deterministic") {
      const data = payload as DeterministicAnalysis;
      latestDeterministicRef.current = data;
      setDeterministic(data);
      setStage("deterministic");
      setStatusMessage("Cores e fontes extraídas. Iniciando auditoria com IA...");
    } else if (eventName === "capture_ready") {
      // A captura usou o tempo do pedido: a análise com IA segue em outro (requestCaptureAnalysis)
      pendingDomTreeRef.current = (payload as { domTree: DomNodeSummary[] }).domTree;
    } else if (eventName === "ai_analysis_complete") {
      // Evento final do modo Completa: o Redesign segue em partes, com a tela já liberada
      hasFinalEventRef.current = true;
      const fullPayload = payload as AnalysisResult & { modelUsed?: string };
      const { modelUsed: used, ...structural } = fullPayload;
      const data = { ...structural, redesign_parts: getRedesignParts(structural) };
      setAiResult(data);
      setModelUsed(used ?? null);
      setActiveTab("redesign");
      setStage("complete");
      setStatusMessage("DNA Visual, Wireframe e Auditoria UX prontos.");
      setResultsReadyCount((n) => n + 1);
      if (captureDraftRef.current) {
        void deleteCaptureDraft(captureDraftRef.current.id);
        captureDraftRef.current = null;
        setCaptureDraft(null);
      }
      generateRedesignParts(data, saveCurrentRun(data));
    } else if (eventName === "ai_complete") {
      hasFinalEventRef.current = true;
      const fullPayload = payload as AnalysisResult & { modelUsed?: string };
      const { modelUsed: used, ...data } = fullPayload;
      setAiResult(data);
      setModelUsed(used ?? null);
      setActiveTab("redesign");
      setStage("complete");
      setStatusMessage(
        used
          ? `Análise completa (${used})! Explore as 4 abas abaixo.`
          : "Análise completa! Explore as 4 abas abaixo."
      );

      setResultsReadyCount((n) => n + 1);
      void saveCurrentRun(data);
    } else if (eventName === "error") {
      const data = payload as { message?: string };
      hasFinalEventRef.current = true;
      handleRunFailure(data.message || "Falha ao analisar a URL informada.");
    }
    },
    [generateRedesignParts, handleRunFailure, saveCurrentRun]
  );

  const updateDraftScreen = useCallback((draft: CaptureDraft) => {
    const payload = draftToScreenshot(draft);
    latestScreenshotRef.current = payload;
    setScreenshotData(payload);
  }, []);

  /** Salva o rascunho no navegador e reflete o progresso na tela. */
  const persistChunkDraft = useCallback(
    async (draft: CaptureDraft): Promise<CaptureDraft> => {
      const saved = await saveCaptureDraft(draft);
      const next = saved ?? draft;
      captureDraftRef.current = next;
      setCaptureDraft(next);
      updateDraftScreen(next);
      return next;
    },
    [updateDraftScreen]
  );

  const fetchCaptureChunk = useCallback(
    async (
      draft: CaptureDraft,
      device: "desktop" | "mobile",
      signal: AbortSignal,
      collectDetails = false
    ): Promise<CaptureChunkResponse> => {
      const response = await fetch("/api/capture-chunk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: draft.url,
          device,
          fromY: device === "desktop" ? draft.desktopHeight : draft.mobileHeight,
          expectedSignature: device === "desktop" ? draft.signature : draft.mobileSignature,
          cookies: device === "desktop" ? draft.cookies : draft.mobileCookies,
          collectDetails: collectDetails || undefined,
        }),
        signal,
      });
      // Erros da plataforma (ex.: 504 da Vercel) não vêm em JSON
      const data = (await response.json().catch(() => null)) as CaptureChunkResponse & {
        code?: string;
        message?: string;
      } | null;
      if (!response.ok || !data?.tiles) {
        const err = new Error(data?.message || "Não foi possível capturar esta parte da página.");
        (err as Error & { code?: string }).code = data?.code;
        throw err;
      }
      return data;
    },
    []
  );

  /** Análise estrutural a partir da captura já salva (não captura de novo). */
  const analyzeDraft = useCallback(
    async (draft: CaptureDraft, signal: AbortSignal) => {
      const payload = draftToScreenshot(draft);
      latestScreenshotRef.current = payload;
      setScreenshotData(payload);
      const det = runDeterministicAnalysis({
        url: draft.url,
        finalUrl: draft.finalUrl,
        title: draft.title,
        screenshotBase64: draft.screenshot,
        captureTiles: draft.desktopTiles,
        mobileTiles: draft.mobileTiles,
        assets: draft.assets,
        captureInfo: payload.captureInfo,
        accessibility: draft.accessibility,
        domTree: draft.domTree ?? [],
        pageBackground: draft.pageBackground,
        loadedFonts: draft.loadedFonts ?? [],
        cleanupStats: { hiddenOverlays: 0, removedNodes: 0, strippedDataAttributes: 0 },
      } as ScrapeResult);
      latestDeterministicRef.current = det;
      setDeterministic(det);
      setStage("analyzing_ai");
      setStatusMessage(
        "Página capturada. Gerando DNA visual, wireframe e auditoria de UX com Gemini..."
      );

      const response = await fetch("/api/analyze-capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: draft.finalUrl,
          title: draft.title,
          tiles: await shrinkTilesForRequest(draft.desktopTiles),
          sections: draft.assets?.sections ?? [],
          captureInfo: payload.captureInfo,
          domTree: draft.domTree ?? [],
          deterministic: det,
          accessibility: draft.accessibility,
        }),
        signal,
      });
      const data = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (response.ok && data) {
        handleSseBlock(`event: ai_analysis_complete\ndata: ${JSON.stringify(data)}`);
      } else {
        handleRunFailure(
          data?.message || "A IA não respondeu a tempo. Tente novamente em alguns instantes."
        );
      }
    },
    [handleRunFailure, handleSseBlock]
  );

  /**
   * Captura a página inteira, em geral em uma visita, e salva a cada resposta; o que faltar vai
   * em outro pedido. Depois roda a análise sobre o que foi salvo.
   */
  const runChunkedCapture = useCallback(
    async (initialDraft: CaptureDraft, signal: AbortSignal) => {
      let draft = initialDraft;
      captureDraftRef.current = draft;
      setCaptureDraft(draft);
      updateDraftScreen(draft);
      const fmt = (n: number) => n.toLocaleString("pt-BR");

      try {
        let stalls = 0;
        while (!draft.desktopComplete) {
          if (signal.aborted) return;
          setStage("scraping");
          setStatusMessage(
            draft.desktopHeight
              ? `Capturando a página... ${draft.totalHeight ? Math.round((draft.desktopHeight / draft.totalHeight) * 100) : 0}% (${fmt(draft.desktopHeight)}px${draft.totalHeight ? ` de ${fmt(draft.totalHeight)}px` : ""})`
              : "Abrindo o site e capturando a página inteira..."
          );
          const finishPartial = stalls >= 3;
          const before = draft.desktopHeight;
          const res = await fetchCaptureChunk(draft, "desktop", signal, finishPartial);
          draft = await persistChunkDraft(applyChunkToDraft(draft, "desktop", res));
          if (res.capturedEnd <= before && !res.isComplete) stalls += 1;
          else stalls = 0;
          if (finishPartial) break;
        }
        if (signal.aborted) return;

        if (!draft.mobileComplete) {
          try {
            let mobileStalls = 0;
            while (!draft.mobileComplete) {
              if (signal.aborted) return;
              setStatusMessage("Capturando a visão Mobile (390px)...");
              const before = draft.mobileHeight;
              const res = await fetchCaptureChunk(draft, "mobile", signal);
              draft = await persistChunkDraft(applyChunkToDraft(draft, "mobile", res));
              if (res.capturedEnd <= before && !res.isComplete) {
                mobileStalls += 1;
                if (mobileStalls >= 3) {
                  draft = await persistChunkDraft({ ...draft, mobileComplete: true });
                  break;
                }
              }
            }
          } catch (err) {
            if (signal.aborted) return;
            // Sem Mobile, o comparador usa a captura Desktop com um rótulo
            if ((err as { code?: string }).code !== "PAGE_CHANGED") {
              console.warn("[Captura] Visão Mobile ignorada:", err);
            }
            draft = await persistChunkDraft({ ...draft, mobileComplete: true });
          }
        }
        if (signal.aborted) return;

        draft = await persistChunkDraft({ ...draft, stage: "captured" });
        if (signal.aborted) return;
        await analyzeDraft(draft, signal);
      } catch (err) {
        if (signal.aborted) {
          setStage("idle");
          setStatusMessage(
            draft.desktopHeight > 0
              ? "Captura interrompida. Ela ficou salva — use “Continuar captura” quando quiser."
              : "Captura interrompida antes da primeira imagem."
          );
          return;
        }
        const code = (err as { code?: string }).code;
        if (code === "PAGE_CHANGED") {
          captureDraftRef.current = null;
          setCaptureDraft(null);
          void deleteCaptureDraft(draft.id);
        }
        handleRunFailure(
          err instanceof Error ? err.message : "Não foi possível capturar a página."
        );
      }
    },
    [analyzeDraft, fetchCaptureChunk, handleRunFailure, persistChunkDraft, updateDraftScreen]
  );

  /** Pede a análise estrutural da captura em tela, quando ela não coube no pedido da captura. */
  const requestCaptureAnalysis = useCallback(
    async (signal: AbortSignal) => {
      const shot = latestScreenshotRef.current;
      const domTree = pendingDomTreeRef.current;
      if (!shot?.captureTiles || !domTree) return;
      setStage("analyzing_ai");
      setStatusMessage("Página capturada. Gerando DNA visual, wireframe e auditoria de UX com Gemini...");

      const response = await fetch("/api/analyze-capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: shot.finalUrl,
          title: shot.title,
          tiles: await shrinkTilesForRequest(shot.captureTiles),
          sections: shot.assets?.sections ?? [],
          captureInfo: shot.captureInfo,
          domTree,
          deterministic: latestDeterministicRef.current,
          accessibility: shot.accessibility,
        }),
        signal,
      });
      // Erros da plataforma (ex.: 504 da Vercel) não vêm em JSON
      const data = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (response.ok && data) {
        pendingDomTreeRef.current = null;
        handleSseBlock(`event: ai_analysis_complete\ndata: ${JSON.stringify(data)}`);
      } else {
        handleRunFailure(
          data?.message || "A IA não respondeu a tempo. Tente novamente em alguns instantes."
        );
      }
    },
    [handleRunFailure, handleSseBlock]
  );

  const handleAnalyze = useCallback(
    async (url: string, options?: { reuseScrape?: boolean }) => {
      const reuseScrape = Boolean(options?.reuseScrape);
      resetRedesignQueue();
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      // A nova tentativa mantém o modo da análise em tela, não o selecionado agora
      const runMode = reuseScrape ? activeRunModeRef.current : mode;
      activeRunModeRef.current = runMode;
      hasFinalEventRef.current = false;
      setComparePair(null);
      setErrorMessage(null);

      if (!reuseScrape) {
        // Analisar sempre começa do zero; retomar é só em "Continuar captura" e "Tentar novamente"
        if (captureDraftRef.current) {
          void deleteCaptureDraft(captureDraftRef.current.id);
          captureDraftRef.current = null;
          setCaptureDraft(null);
        }
        pendingDomTreeRef.current = null;
        savedEntryRef.current = null;
        setAiResult(null);
        setModelUsed(null);
        latestScreenshotRef.current = null;
        latestDeterministicRef.current = null;
        setScreenshotData(null);
        setDeterministic(null);
        setActiveTab("redesign");
        setStage("scraping");
        setStatusMessage("Abrindo o site para captura...");
      } else {
        setStage("analyzing_ai");
        setStatusMessage(
          captureDraftRef.current?.desktopHeight
            ? "Retomando a captura salva no navegador..."
            : "Reaproveitando captura em cache e consultando Gemini..."
        );
      }

      try {
        if (runMode === "full") {
          if (reuseScrape && pendingDomTreeRef.current) {
            await requestCaptureAnalysis(controller.signal);
            return;
          }
          let draft = captureDraftRef.current;
          if (!draft) {
            draft = await saveCaptureDraft({
              url,
              finalUrl: url,
              title: "",
              stage: "capturing",
              screenshot: "",
              desktopTiles: [],
              mobileTiles: [],
              desktopHeight: 0,
              mobileHeight: 0,
              totalHeight: 0,
              mobileTotalHeight: 0,
              desktopComplete: false,
              mobileComplete: false,
            });
            if (draft) {
              captureDraftRef.current = draft;
              setCaptureDraft(draft);
            }
          }
          if (draft) {
            await runChunkedCapture(draft, controller.signal);
            return;
          }
        }
        if (pendingDomTreeRef.current) {
          await requestCaptureAnalysis(controller.signal);
          return;
        }

        const response = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, mode: runMode }),
          signal: controller.signal,
        });

        if (!response.body) {
          throw new Error("Resposta do servidor não retornou um stream de eventos.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";

          for (const block of blocks) {
            if (block.trim()) {
              handleSseBlock(block);
            }
          }
        }

        if (buffer.trim()) {
          handleSseBlock(buffer);
        }
        if (pendingDomTreeRef.current) {
          await requestCaptureAnalysis(controller.signal);
          return;
        }
        if (!hasFinalEventRef.current) {
          throw new Error("A conexão foi interrompida antes do fim da análise.");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : "Erro de conexão ao executar a análise.";
        handleRunFailure(msg);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [handleRunFailure, handleSseBlock, mode, requestCaptureAnalysis, resetRedesignQueue, runChunkedCapture]
  );

  const handleUploadImage = useCallback(
    async (file: File, contextUrl?: string) => {
      const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
      if (!allowedTypes.includes(file.type)) {
        setStage("error");
        const msg = "Formato não suportado. Envie uma imagem PNG, JPEG ou WebP.";
        setErrorMessage(msg);
        setStatusMessage(msg);
        return;
      }

      if (file.size > 5 * 1024 * 1024) {
        setStage("error");
        const msg = "A imagem excede o limite máximo de 5 MB.";
        setErrorMessage(msg);
        setStatusMessage(msg);
        return;
      }

      resetRedesignQueue();
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      pendingDomTreeRef.current = null;
      savedEntryRef.current = null;
      setComparePair(null);
      setErrorMessage(null);
      setDeterministic(null);
      setAiResult(null);
      setActiveTab("redesign");
      setStage("analyzing_ai");
      setStatusMessage("Analisando print enviado manualmente com Gemini...");

      try {
        // Lê em base64 para exibir a prévia imediatamente na tela
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = typeof reader.result === "string" ? reader.result : "";
            const commaIdx = result.indexOf(",");
            resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
          };
          reader.onerror = () => reject(new Error("Não foi possível ler o arquivo selecionado."));
          reader.readAsDataURL(file);
        });

        setScreenshotData({
          screenshot: base64,
          mimeType: file.type,
          title: file.name,
          finalUrl: contextUrl || "Upload manual de screenshot",
        });

        const formData = new FormData();
        formData.append("image", file);
        if (contextUrl) {
          formData.append("url", contextUrl);
        }

        const response = await fetch("/api/analyze-image", {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });

        const rawData = (await response.json()) as AnalysisResult & {
          error?: string;
          modelUsed?: string;
        };
        if (!response.ok || rawData.error) {
          throw new Error(rawData.error || "Falha ao analisar a imagem com a IA.");
        }

        const { modelUsed: used, ...data } = rawData;
        setAiResult(data);
        setModelUsed(used ?? null);
        setStage("complete");
        setResultsReadyCount((n) => n + 1);
        setStatusMessage(
          used
            ? `Análise visual do print concluída (${used})! Explore as 4 abas abaixo.`
            : "Análise visual do print concluída! Explore as 4 abas abaixo."
        );

        void saveAnalysis({
          url: contextUrl || "print-manual",
          title: file.name,
          mode: "upload",
          screenshot: base64,
          mimeType: file.type,
          result: data,
        }).then(() => refreshHistory());
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : "Erro ao processar a imagem enviada.";
        setStage("error");
        setErrorMessage(msg);
        setStatusMessage(msg);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [refreshHistory, resetRedesignQueue]
  );

  const handleOpenSavedAnalysis = useCallback((saved: SavedAnalysis) => {
    // Evita que uma análise ou um Redesign em andamento sobrescreva o item aberto
    resetRedesignQueue();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;

    const savedScreenshot: ScreenshotPayload = {
      screenshot: saved.screenshot,
      mimeType: saved.mimeType,
      captureTiles: toTiles(saved.captureTiles, saved.fullPageScreenshot),
      mobileTiles: toTiles(saved.mobileTiles, saved.mobileScreenshot),
      assets: saved.assets,
      captureInfo: saved.captureInfo,
      accessibility: saved.accessibility,
      title: saved.title,
      finalUrl: saved.url,
    };
    pendingDomTreeRef.current = null;
    savedEntryRef.current = { id: saved.id, createdAt: saved.createdAt };
    latestScreenshotRef.current = savedScreenshot;
    latestDeterministicRef.current = saved.deterministic ?? null;
    if (saved.mode !== "upload") activeRunModeRef.current = saved.mode;

    setComparePair(null);
    setErrorMessage(null);
    setScreenshotData(savedScreenshot);
    setDeterministic(saved.deterministic ?? null);
    setAiResult(latestResultsRef.current.get(saved.id) ?? saved.result);
    if (previewScrollRef.current) {
      previewScrollRef.current.scrollTop = 0;
    }
    setActiveTab("redesign");
    setStage("complete");
    setStatusMessage("Análise carregada do histórico local.");
    setResultsReadyCount((n) => n + 1);
    setIsHistoryOpen(false);
  }, [resetRedesignQueue]);

  const handleContinueRedesign = useCallback(() => {
    if (aiResult) generateRedesignParts(aiResult);
  }, [aiResult, generateRedesignParts]);

  const handleContinueCapture = useCallback(() => {
    const draft = captureDraftRef.current;
    if (!draft) return;
    activeRunModeRef.current = "full";
    void handleAnalyze(draft.url, { reuseScrape: true });
  }, [handleAnalyze]);

  const handleDiscardCapture = useCallback(() => {
    const draft = captureDraftRef.current;
    if (!draft) return;
    captureDraftRef.current = null;
    setCaptureDraft(null);
    void deleteCaptureDraft(draft.id);
  }, []);

  const handleDeleteSavedAnalysis = useCallback(
    async (id: string) => {
      const item = history.find((h) => h.id === id);
      await deleteAnalysis(id);
      setSelectedCompareIds((prev) => prev.filter((item) => item !== id));
      setComparePair((prev) =>
        prev && (prev[0].id === id || prev[1].id === id) ? null : prev
      );
      await refreshHistory();
      if (item) setUndoNotice({ item, hasFailed: false });
    },
    [history, refreshHistory]
  );

  const handleUndoDelete = useCallback(
    async (item: SavedAnalysis) => {
      const latest = () => latestResultsRef.current.get(item.id);
      const result = latest() ?? item.result;
      const restored = await saveAnalysis({ ...item, result });
      // Parte concluída enquanto o item era regravado
      const newer = latest();
      if (restored && newer && newer !== result) await updateAnalysisResult(item.id, newer);
      setUndoNotice(restored ? null : { item, hasFailed: true });
      await refreshHistory();
    },
    [refreshHistory]
  );

  const handleClearAllHistory = useCallback(async () => {
    await clearHistory();
    latestResultsRef.current.clear();
    setUndoNotice(null);
    setSelectedCompareIds([]);
    setComparePair(null);
    await refreshHistory();
  }, [refreshHistory]);

  const handleToggleCompareId = useCallback((id: string) => {
    setSelectedCompareIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 2) {
        return [prev[1], id];
      }
      return [...prev, id];
    });
  }, []);

  const handleStartCompare = useCallback(() => {
    if (selectedCompareIds.length !== 2) return;
    const itemA = history.find((h) => h.id === selectedCompareIds[0]);
    const itemB = history.find((h) => h.id === selectedCompareIds[1]);
    if (!itemA || !itemB) return;
    stopRedesignQueue("A geração parou quando você abriu a comparação.");
    setComparePair([itemA, itemB]);
    setIsHistoryOpen(false);
  }, [history, selectedCompareIds, stopRedesignQueue]);

  const handleBannerFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      handleUploadImage(file, screenshotData?.finalUrl);
    },
    [handleUploadImage, screenshotData?.finalUrl]
  );

  const hasFullPage = Boolean(screenshotData?.captureTiles?.length);
  const hasPreview = hasFullPage || Boolean(screenshotData?.screenshot);
  // Com captura salva, a única ação é continuar dela
  const canResumeCapture = Boolean(captureDraft?.desktopHeight) && !aiResult;
  const hasAnyResults = Boolean(hasPreview || deterministic || aiResult);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Sempre montada: o painel de progresso some ao concluir e não anunciaria o resultado */}
      <p className="sr-only" aria-live="polite">
        {statusMessage}
      </p>
      <p className="sr-only" aria-live="polite">
        {describeQueueStatus(queueStatus)}
      </p>

      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
              <ScanSearch className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-white">
                Raio-X Web
              </span>
              <span className="ml-2 hidden sm:inline-block rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-xs font-medium text-zinc-400">
                Auditoria UX/UI + Redesign
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-zinc-400 font-mono hidden lg:block">
              Playwright · {modelUsed || "Gemini 3.5 Flash Lite"} · SSE
            </span>
            <button
              ref={historyButtonRef}
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              className="min-h-10 md:min-h-0 inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-white cursor-pointer"
            >
              <History className="h-4 w-4 text-indigo-400" />
              Histórico ({history.length})
            </button>
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Hero / Input */}
        <section className="mx-auto max-w-3xl text-center space-y-5">
          <div className="space-y-2.5">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
              Auditoria de UX, UI e Redesign com IA
            </h1>
            <p className="text-sm sm:text-base text-zinc-400">
              Cole uma URL ou envie um print para auditar acessibilidade, cores, tipografia e
              estrutura da página — e explorar uma proposta de redesign em Desktop e Mobile.
            </p>
          </div>

          <UrlInputBar
            onAnalyze={handleAnalyze}
            onUploadImage={handleUploadImage}
            onCancel={handleCancel}
            mode={mode}
            onModeChange={setMode}
            stage={stage}
            statusMessage={statusMessage}
            isLoading={isLoading}
          />
        </section>

        {/* Alerta de erro */}
        {errorMessage && (
          <div className="mx-auto max-w-3xl flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-950/25 p-4 text-sm text-rose-200">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400 mt-0.5" />
            <div className="flex-1 space-y-1.5">
              <p className="font-semibold text-rose-100">
                {deterministic
                  ? "Análise de IA indisponível no momento (modo parcial ativo)"
                  : "Não foi possível concluir a análise"}
              </p>
              <p className="text-xs sm:text-sm text-rose-200/90">{errorMessage}</p>
              {deterministic && (
                <p className="text-xs text-rose-200/75">
                  A captura de tela e o <strong className="text-rose-100">DNA Visual</strong> (cores, tipografia e border-radius) já foram extraídos e estão disponíveis abaixo.
                </p>
              )}
              {screenshotData?.finalUrl && !isLoading && !canResumeCapture && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => handleAnalyze(screenshotData.finalUrl, { reuseScrape: true })}
                    className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/30 cursor-pointer"
                  >
                    Tentar novamente
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {captureDraft && canResumeCapture && !isLoading && !comparePair && (
          <div className="mx-auto max-w-3xl flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/25 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-amber-100">
                {captureDraft.stage === "captured"
                  ? "Captura completa salva"
                  : `Captura salva em ${captureDraft.totalHeight ? Math.round((captureDraft.desktopHeight / captureDraft.totalHeight) * 100) : 0}%`}
              </p>
              <p className="text-xs text-amber-200/90">
                Ela ficou salva neste navegador. Continue de onde parou, sem refazer o que já foi
                capturado.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={handleContinueCapture}
                className="min-h-10 md:min-h-0 inline-flex items-center rounded-xl border border-amber-400/40 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 cursor-pointer"
              >
                {captureDraft.stage === "captured" ? "Continuar análise" : "Continuar captura"}
              </button>
              <button
                type="button"
                onClick={handleDiscardCapture}
                className="min-h-10 md:min-h-0 inline-flex items-center rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 cursor-pointer"
              >
                Descartar
              </button>
            </div>
          </div>
        )}

        {/* Modo Comparação Lado a Lado (A vs B) */}
        {comparePair ? (
          <CompareView
            analysisA={comparePair[0]}
            analysisB={comparePair[1]}
            onBack={() => setComparePair(null)}
          />
        ) : (
          /* Preview do site capturado + Navegação por 4 abas */
          hasAnyResults && (
          <section className="space-y-6">
            {screenshotData && hasPreview && (
              <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <h2 className="truncate text-sm sm:text-base font-semibold text-white">
                      {screenshotData.title || screenshotData.finalUrl}
                    </h2>
                    {screenshotData.finalUrl.startsWith("http") ? (
                      <a
                        href={screenshotData.finalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 truncate max-w-full"
                      >
                        <span className="truncate">{screenshotData.finalUrl}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 truncate max-w-full">
                        {screenshotData.finalUrl}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {aiResult ? (
                      <>
                        <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs font-medium text-zinc-300">
                          {aiResult.metadata.detected_niche}
                        </span>
                        <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
                          {aiResult.metadata.design_tone}
                        </span>
                        {modelUsed && (
                          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-medium text-emerald-300">
                            {modelUsed}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const md = buildSingleAnalysisMarkdown(
                              screenshotData,
                              aiResult,
                              deterministic
                            );
                            const blob = new Blob([md], {
                              type: "text/markdown;charset=utf-8",
                            });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement("a");
                            link.href = url;
                            link.download = "raio-x-relatorio.md";
                            document.body.appendChild(link);
                            link.click();
                            link.remove();
                            URL.revokeObjectURL(url);
                          }}
                          className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 hover:text-white cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          Exportar .md
                        </button>
                      </>
                    ) : (
                      isLoading && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-200">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Analisando com IA...
                        </span>
                      )
                    )}
                  </div>
                </div>

                {isLoading && !aiResult && (
                  <div className="border-t border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
                    {hasFullPage && (
                      <p className="text-center text-xs font-mono text-zinc-400">
                        Página completa · role dentro da moldura para inspecionar
                      </p>
                    )}

                    <div
                      ref={previewScrollRef}
                      className={`mx-auto max-w-4xl overflow-hidden rounded-xl border border-zinc-800 shadow-lg shadow-black/40 ${
                        hasFullPage
                          ? "max-h-[600px] overflow-y-auto"
                          : ""
                      }`}
                    >
                      {screenshotData.captureTiles?.length ? (
                        <CaptureImage
                          tiles={screenshotData.captureTiles}
                          tileWidth={1440}
                          alt={`Captura da página inteira de ${screenshotData.finalUrl}`}
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`data:${screenshotData.mimeType || "image/jpeg"};base64,${screenshotData.screenshot}`}
                          alt={`Captura da primeira tela de ${screenshotData.finalUrl}`}
                          className="w-full h-auto block object-cover object-top"
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Aviso de Redirect / Login Wall / Anti-Bot */}
            {screenshotData?.warning && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/25 px-4 py-3.5 text-sm text-amber-200">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-xs sm:text-sm font-medium text-amber-100">
                      Aviso de redirecionamento ou barreira de acesso
                    </p>
                    <p className="text-xs text-amber-200/90">
                      {screenshotData.warning.message}
                    </p>
                  </div>
                </div>
                <div className="shrink-0">
                  <input
                    ref={bannerFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleBannerFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => bannerFileInputRef.current?.click()}
                    className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    Enviar print real da página
                  </button>
                </div>
              </div>
            )}

            {/* Sem overflow-hidden aqui: as abas são sticky dentro deste contêiner */}
            {(deterministic || aiResult) && (
              <div ref={resultsRef} className="scroll-mt-[4.5rem] space-y-6">
                {/* Barra de 4 abas */}
                <div
                  role="tablist"
                  aria-label="Resultados da análise"
                  className="sticky top-[4.5rem] z-[35] grid grid-cols-4 gap-1 sm:gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/95 p-1.5 backdrop-blur-md"
                >
                  {TABS.map((tab, index) => {
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.id;
                    const tabLabel =
                      tab.id === "redesign" && hasFullPage
                        ? "Redesign Completo"
                        : tab.label;
                    return (
                      <button
                        key={tab.id}
                        id={`tab-${tab.id}`}
                        role="tab"
                        type="button"
                        aria-selected={isActive}
                        aria-label={tabLabel}
                        aria-controls="results-panel"
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => selectTab(tab.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, index)}
                        className={`flex min-w-0 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 rounded-xl px-1 sm:px-2 lg:px-3.5 py-1.5 sm:py-2.5 text-xs sm:text-sm font-medium transition-all cursor-pointer ${
                          isActive
                            ? "bg-indigo-500 text-white shadow-sm shadow-indigo-500/30"
                            : "text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="sm:hidden">{tab.shortLabel}</span>
                        <span className="hidden sm:inline">{tabLabel}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Conteúdo da aba ativa */}
                <div id="results-panel" role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
                  {activeTab === "visual_dna" && (
                    <VisualDnaTab
                      visualDna={aiResult?.visual_dna}
                      deterministic={deterministic}
                      wireframeBlocks={aiResult?.wireframe_blocks}
                      onFocusWireframeSection={handleFocusWireframeSection}
                      isAiLoading={isLoading}
                    />
                  )}
                  {activeTab === "wireframe" && (
                    <WireframeTab
                      blocks={aiResult?.wireframe_blocks}
                      metadata={aiResult?.metadata}
                      screenshotBase64={screenshotData?.screenshot}
                      captureTiles={screenshotData?.captureTiles}
                      screenshotMimeType={screenshotData?.mimeType}
                      domSections={screenshotData?.assets?.sections}
                      captureInfo={screenshotData?.captureInfo}
                      initialFocusedIndex={focusedWireframeIndex}
                      onConsumeFocus={handleConsumeWireframeFocus}
                      isAiLoading={isLoading}
                    />
                  )}
                  {activeTab === "ux_audit" && (
                    <UxAuditTab
                      uxAudit={aiResult?.ux_audit}
                      accessibility={screenshotData?.accessibility}
                      wireframeBlocks={aiResult?.wireframe_blocks}
                      onFocusWireframeSection={handleFocusWireframeSection}
                      isAiLoading={isLoading}
                    />
                  )}
                  {activeTab === "redesign" && (
                    <RedesignTab
                      screenshotBase64={screenshotData?.screenshot}
                      captureTiles={screenshotData?.captureTiles}
                      mobileTiles={screenshotData?.mobileTiles}
                      screenshotMimeType={screenshotData?.mimeType}
                      captureInfo={screenshotData?.captureInfo}
                      surfaceColor={aiResult?.visual_dna.palette.surface}
                      result={aiResult}
                      queueStatus={queueStatus}
                      onStopQueue={() => stopRedesignQueue("Você parou a geração.")}
                      onContinueQueue={handleContinueRedesign}
                      isAiLoading={isLoading}
                      partialError={errorMessage}
                      onRetryRedesign={
                        !canResumeCapture && screenshotData?.finalUrl?.startsWith("http")
                          ? () =>
                              handleAnalyze(screenshotData.finalUrl, {
                                reuseScrape: true,
                              })
                          : undefined
                      }
                    />
                  )}
                </div>
              </div>
            )}
          </section>
          )
        )}
      </main>

      <HistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        returnFocusRef={historyButtonRef}
        analyses={history}
        selectedCompareIds={selectedCompareIds}
        onToggleCompareId={handleToggleCompareId}
        onOpenAnalysis={handleOpenSavedAnalysis}
        onDeleteAnalysis={handleDeleteSavedAnalysis}
        undoNotice={undoNotice}
        onUndoDelete={handleUndoDelete}
        onClearHistory={() => {
          void handleClearAllHistory();
        }}
        onStartCompare={handleStartCompare}
      />
    </div>
  );
}
