import { z } from "zod";
import {
  analyzeWithGemini,
  analyzeStructuralWithGemini,
  REQUEST_BUDGET_MS,
} from "@/lib/ai/client";
import { classifyError } from "@/lib/ai/errors";
import type {
  AnalysisResult,
  StructuralAnalysisResult,
} from "@/lib/ai/schema";
import {
  runDeterministicAnalysis,
  type DeterministicAnalysis,
} from "@/lib/analyzer/deterministic";
import type { CaptureTile } from "@/lib/capture/tiles";
import {
  normalizeTargetUrl,
  scrapePage,
  type AccessibilityReport,
  type AnalysisMode,
  type CaptureInfo,
  type PageAssets,
  type ScrapeResult,
} from "@/lib/scraper/browser";

// Permite até 60s de execução serverless (scraping Playwright + chamadas Gemini em sequência)
export const maxDuration = 60;

// Com menos que isso, a IA não termina nesta requisição: o navegador pede a análise da captura
// pronta a /api/analyze-capture, que tem 60s próprios
const MIN_STRUCTURAL_BUDGET_MS = 28_000;

const RequestBodySchema = z.object({
  url: z.string().min(1, "Informe uma URL para análise."),
  mode: z.enum(["fold", "full"]).default("fold"),
});

interface CachedAnalysisEntry {
  screenshot: string;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  assets?: PageAssets;
  captureInfo?: CaptureInfo;
  accessibility?: AccessibilityReport;
  title: string;
  finalUrl: string;
  deterministic: DeterministicAnalysis;
  aiResult: AnalysisResult;
  modelUsed: string;
  expiresAt: number;
}

interface CachedScrapeEntry {
  scrapeResult: ScrapeResult;
  deterministic: DeterministicAnalysis;
  expiresAt: number;
}

interface StructuralEntry {
  result: StructuralAnalysisResult;
  modelUsed: string;
}

interface CachedStructuralEntry extends StructuralEntry {
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const MAX_CACHE_ENTRIES = 50;
const analysisCache = new Map<string, CachedAnalysisEntry>();
const scrapeCache = new Map<string, CachedScrapeEntry>();
const structuralCache = new Map<string, CachedStructuralEntry>();

function getCachedStructural(key: string): StructuralEntry | null {
  const entry = structuralCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    structuralCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedStructural(key: string, entry: StructuralEntry) {
  if (structuralCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = structuralCache.keys().next().value;
    if (oldestKey) structuralCache.delete(oldestKey);
  }
  structuralCache.set(key, {
    ...entry,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

function getCachedScrape(key: string): CachedScrapeEntry | null {
  const entry = scrapeCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    scrapeCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedScrape(
  key: string,
  entry: Omit<CachedScrapeEntry, "expiresAt">
) {
  if (scrapeCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = scrapeCache.keys().next().value;
    if (oldestKey) scrapeCache.delete(oldestKey);
  }
  scrapeCache.set(key, {
    ...entry,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

function getCachedAnalysis(key: string): CachedAnalysisEntry | null {
  const entry = analysisCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    analysisCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedAnalysis(key: string, entry: Omit<CachedAnalysisEntry, "expiresAt">) {
  if (analysisCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = analysisCache.keys().next().value;
    if (oldestKey) analysisCache.delete(oldestKey);
  }
  analysisCache.set(key, {
    ...entry,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

function getFinalCacheKey(mode: AnalysisMode, finalUrl: string): string | null {
  try {
    return `${mode}:${normalizeTargetUrl(finalUrl)}`;
  } catch {
    return null;
  }
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(request: Request): Promise<Response> {
  const deadlineAt = Date.now() + REQUEST_BUDGET_MS;
  const encoder = new TextEncoder();

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return new Response(
      formatSseEvent("error", {
        code: "INVALID_JSON",
        message: "Corpo da requisição inválido. Envie um JSON com o campo { url }.",
      }),
      {
        status: 400,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      }
    );
  }

  const parsedBody = RequestBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return new Response(
      formatSseEvent("error", {
        code: "INVALID_URL",
        message: parsedBody.error.issues[0]?.message || "URL inválida.",
      }),
      {
        status: 400,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      }
    );
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = normalizeTargetUrl(parsedBody.data.url);
  } catch (err) {
    return new Response(formatSseEvent("error", classifyError(err)), {
      status: 400,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  const mode: AnalysisMode = parsedBody.data.mode;
  const cacheKey = `${mode}:${normalizedUrl}`;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(formatSseEvent(event, data)));
      };

      try {
        // Verifica cache em memória (TTL de 5 minutos, separado por modo fold/full)
        const cached = getCachedAnalysis(cacheKey);
        if (cached) {
          send("status", {
            status: "scraping",
            cached: true,
            message: "Resultado encontrado em cache (TTL 5 min). Carregando instantaneamente...",
          });

          send("screenshot", {
            screenshot: cached.screenshot,
            captureTiles: cached.captureTiles,
            mobileTiles: cached.mobileTiles,
            assets: cached.assets,
            captureInfo: cached.captureInfo,
            accessibility: cached.accessibility,
            title: cached.title,
            finalUrl: cached.finalUrl,
            cached: true,
          });

          send("deterministic", cached.deterministic);
          send("ai_complete", { ...cached.aiResult, modelUsed: cached.modelUsed });
          return;
        }

        // 1. Reaproveita scraping em cache (TTL 5 min) se disponível — evita reexecutar Playwright no "Tentar novamente"
        const cachedScrape = getCachedScrape(cacheKey);
        let scrapeResult: ScrapeResult;
        let deterministic: DeterministicAnalysis;

        if (cachedScrape) {
          scrapeResult = cachedScrape.scrapeResult;
          deterministic = cachedScrape.deterministic;

          send("status", {
            status: "analyzing_ai",
            cached: true,
            message: "Reaproveitando captura em cache e consultando Gemini...",
          });
        } else {
          send("status", {
            status: "scraping",
            message:
              mode === "full"
                ? "Abrindo o site e capturando a página inteira (Desktop e Mobile)..."
                : "Abrindo o site e preparando a captura da primeira tela...",
          });

          scrapeResult = await scrapePage(normalizedUrl, mode, (message) => {
            send("status", {
              status: "scraping",
              message,
            });
          });
          deterministic = runDeterministicAnalysis(scrapeResult);

          // Salva scraping no cache antes da IA para que falhas do Gemini permitam retry instantâneo
          if (!scrapeResult.warning) {
            setCachedScrape(cacheKey, { scrapeResult, deterministic });
          }
        }

        // A nova tentativa usa a URL final, que muda quando o site redireciona
        const finalCacheKey = getFinalCacheKey(mode, scrapeResult.finalUrl) ?? cacheKey;
        if (!cachedScrape && !scrapeResult.warning && finalCacheKey !== cacheKey) {
          setCachedScrape(finalCacheKey, { scrapeResult, deterministic });
        }

        // 2. event: screenshot
        send("screenshot", {
          screenshot: scrapeResult.screenshotBase64,
          captureTiles: scrapeResult.captureTiles,
          mobileTiles: scrapeResult.mobileTiles,
          assets: scrapeResult.assets,
          captureInfo: scrapeResult.captureInfo,
          accessibility: scrapeResult.accessibility,
          title: scrapeResult.title,
          finalUrl: scrapeResult.finalUrl,
          warning: scrapeResult.warning,
        });

        // 3. event: deterministic
        send("deterministic", deterministic);

        // Etapa intermediária antes da resposta da IA
        if (!cachedScrape) {
          send("status", {
            status: "analyzing_ai",
            message:
              mode === "full"
                ? "Gerando DNA visual, wireframe e auditoria de UX com Gemini..."
                : "Gerando DNA visual, wireframe, auditoria de UX e redesign com Gemini...",
          });
        }

        const baseAiInput = {
          url: scrapeResult.finalUrl,
          title: scrapeResult.title,
          screenshotBase64: scrapeResult.screenshotBase64,
          captureTiles: scrapeResult.captureTiles,
          pageAssets: scrapeResult.assets,
          captureInfo: scrapeResult.captureInfo,
          domTree: scrapeResult.domTree,
          deterministic,
          accessibility: scrapeResult.accessibility,
          deadlineAt,
        };

        let fallbackNotified = false;
        const notifyFallbackOnce = (fromModel: string, toModel: string) => {
          if (fallbackNotified) return;
          fallbackNotified = true;
          send("status", {
            status: "analyzing_ai",
            message: `${fromModel} sob alta demanda — continuando geração com ${toModel}...`,
          });
        };

        if (mode === "full") {
          // Repetir a URL em até 5 min reaproveita também a análise, desde que a captura seja
          // a mesma: os blocos apontam para as seções dela
          let structural = cachedScrape ? getCachedStructural(cacheKey) : null;
          if (structural) {
            console.log(
              `[Analyze:full] Análise estrutural reaproveitada do cache (${structural.modelUsed})`
            );
          } else if (deadlineAt - Date.now() < MIN_STRUCTURAL_BUDGET_MS) {
            console.log("[Analyze:full] Captura demorada: a análise segue em /api/analyze-capture");
            // event: capture_ready (evento final quando a IA fica para a próxima requisição)
            send("capture_ready", { domTree: scrapeResult.domTree });
            return;
          } else {
            const structuralRes = await analyzeStructuralWithGemini({
              ...baseAiInput,
              onFallback: notifyFallbackOnce,
            });
            console.log(
              `[Analyze:full] Análise estrutural (${scrapeResult.captureTiles?.length ?? 1} faixas) concluída em ${(structuralRes.durationMs / 1000).toFixed(1)}s (${structuralRes.modelUsed})`
            );
            structural = {
              result: structuralRes.result,
              modelUsed: structuralRes.modelUsed,
            };
            if (!scrapeResult.warning) {
              for (const key of new Set([cacheKey, finalCacheKey])) {
                setCachedStructural(key, structural);
              }
            }
          }

          // 4. event: ai_analysis_complete (evento final do modo "full"). O HTML do Redesign
          // é pedido depois pelo navegador, em partes, a /api/redesign-part
          send("ai_analysis_complete", {
            ...structural.result,
            redesign_hero: {
              html_tailwind: "",
              design_rationale: structural.result.redesign_hero.design_rationale,
            },
            modelUsed: structural.modelUsed,
          });
          return;
        }

        // 4. event: ai_complete (evento final do modo "fold")
        const { result: aiResult, modelUsed } = await analyzeWithGemini({
          ...baseAiInput,
          onFallback: notifyFallbackOnce,
        });

        // Não grava no cache com aviso de bloqueio/login wall
        if (!scrapeResult.warning) {
          setCachedAnalysis(cacheKey, {
            screenshot: scrapeResult.screenshotBase64,
            captureTiles: scrapeResult.captureTiles,
            mobileTiles: scrapeResult.mobileTiles,
            assets: scrapeResult.assets,
            captureInfo: scrapeResult.captureInfo,
            accessibility: scrapeResult.accessibility,
            title: scrapeResult.title,
            finalUrl: scrapeResult.finalUrl,
            deterministic,
            aiResult,
            modelUsed,
          });
        }

        send("ai_complete", { ...aiResult, modelUsed });
      } catch (error) {
        // 5. event: error (log completo nos logs do servidor/Vercel para diagnóstico)
        console.error("[Analyze] Erro no pipeline:", error);
        send("error", classifyError(error));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
