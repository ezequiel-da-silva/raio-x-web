import { z } from "zod";
import {
  analyzeWithGemini,
  analyzeStructuralWithGemini,
  generateRedesignHtmlWithGemini,
  REQUEST_BUDGET_MS,
} from "@/lib/ai/client";
import type {
  AnalysisResult,
  StructuralAnalysisResult,
} from "@/lib/ai/schema";
import {
  runDeterministicAnalysis,
  type DeterministicAnalysis,
} from "@/lib/analyzer/deterministic";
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

const RequestBodySchema = z.object({
  url: z.string().min(1, "Informe uma URL para análise."),
  mode: z.enum(["fold", "full"]).default("fold"),
  reuseScrape: z.boolean().optional(),
});

interface CachedAnalysisEntry {
  screenshot: string;
  fullPageScreenshot?: string;
  mobileScreenshot?: string;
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

interface CachedStructuralEntry {
  result: StructuralAnalysisResult;
  modelUsed: string;
  durationMs: number;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const MAX_CACHE_ENTRIES = 50;
const analysisCache = new Map<string, CachedAnalysisEntry>();
const scrapeCache = new Map<string, CachedScrapeEntry>();
const structuralCache = new Map<string, CachedStructuralEntry>();

function getCachedStructural(key: string): CachedStructuralEntry | null {
  const entry = structuralCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    structuralCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedStructural(
  key: string,
  entry: Omit<CachedStructuralEntry, "expiresAt">
) {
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

// Mensagens emitidas por normalizeTargetUrl e formatNavigationError (src/lib/scraper/browser.ts)
const INVALID_URL_PATTERNS = [
  /^Informe uma URL/i,
  /^Informe um domínio/i,
  /^Formato de URL inválido/i,
  /^Apenas URLs com protocolo/i,
  /^URL bloqueada por segurança/i,
  /^Não foi possível acessar a URL/i,
  /^Não foi possível resolver o domínio/i,
];

/**
 * Converte o erro em mensagem para o usuário. O texto original nunca é repassado, exceto nas
 * mensagens escritas por nós em INVALID_URL_PATTERNS; o detalhe técnico fica nos logs.
 */
function classifyError(error: unknown): { code: string; message: string } {
  if (error instanceof z.ZodError) {
    return {
      code: "VALIDATION_ERROR",
      message: "A IA retornou uma resposta em formato inesperado. Tente novamente.",
    };
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  if (INVALID_URL_PATTERNS.some((pattern) => pattern.test(rawMessage))) {
    return { code: "INVALID_URL", message: rawMessage };
  }

  // Antes dos demais: o log do navegador traz URLs e números que casariam com outros padrões
  if (
    lower.includes("falha ao iniciar chromium") ||
    lower.includes("browsertype.launch") ||
    lower.includes("executable doesn't exist")
  ) {
    return {
      code: "SCRAPER_ERROR",
      message:
        "Não foi possível abrir o site para análise agora. Tente novamente em alguns instantes.",
    };
  }

  if (lower.includes("timeout") || lower.includes("tempo limite")) {
    return {
      code: "TIMEOUT",
      message:
        lower.includes("gemini") || lower.includes("modelo")
          ? "A IA não respondeu a tempo. Tente novamente em alguns instantes."
          : "O site demorou demais para carregar. Verifique se ele está acessível e tente novamente.",
    };
  }

  if (lower.includes("gemini_api_key")) {
    return {
      code: "MISSING_API_KEY",
      message: "A análise com IA está indisponível no momento. Tente novamente mais tarde.",
    };
  }

  if (
    lower.includes("503") ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded")
  ) {
    return {
      code: "AI_OVERLOADED",
      message:
        "O servidor de IA do Gemini está com alta demanda no momento. Isso costuma ser temporário — aguarde alguns segundos e tente novamente.",
    };
  }

  if (
    lower.includes("429") ||
    lower.includes("quota") ||
    lower.includes("resource_exhausted")
  ) {
    return {
      code: "AI_RATE_LIMIT",
      message:
        "Limite temporário de requisições da API do Gemini atingido. Aguarde um instante e tente novamente.",
    };
  }

  if (
    lower.includes("api key") ||
    lower.includes("gemini") ||
    lower.includes("google")
  ) {
    return {
      code: "AI_API_ERROR",
      message:
        "Não foi possível concluir a análise com a IA do Gemini. Tente novamente em alguns instantes.",
    };
  }

  return {
    code: "INTERNAL_ERROR",
    message: "Ocorreu um erro inesperado durante a análise. Tente novamente em alguns instantes.",
  };
}

/** Motivo em uma frase para quando só o HTML do Redesign falha. */
function describeRedesignFailure(code: string): string {
  switch (code) {
    case "AI_OVERLOADED":
      return "O Gemini está com alta demanda no momento.";
    case "TIMEOUT":
      return "O Gemini não respondeu a tempo.";
    case "AI_RATE_LIMIT":
      return "O limite temporário de requisições do Gemini foi atingido.";
    default:
      return "O Gemini não conseguiu gerar o HTML desta vez.";
  }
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
            fullPageScreenshot: cached.fullPageScreenshot,
            mobileScreenshot: cached.mobileScreenshot,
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
                ? "Abrindo site em Chromium headless (1440×900), capturando faixas até 6000px e visão Mobile (390px)..."
                : "Abrindo site em Chromium headless (1440×900) e removendo overlays...",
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
          fullPageScreenshot: scrapeResult.fullPageScreenshotBase64,
          mobileScreenshot: scrapeResult.mobileScreenshotBase64,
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
                ? "Gerando redesign completo (5 blocos), wireframe e auditoria com Gemini..."
                : "Gerando DNA visual, wireframe, auditoria de UX e redesign com Gemini...",
          });
        }

        // 4. event: ai_complete (no modo "full", dispara 2 chamadas paralelas: JSON leve + HTML puro)
        let aiResult: AnalysisResult;
        let modelUsed: string;
        let isRedesignComplete = true;

        const baseAiInput = {
          url: scrapeResult.finalUrl,
          title: scrapeResult.title,
          screenshotBase64: scrapeResult.screenshotBase64,
          fullPageScreenshotBase64: scrapeResult.fullPageScreenshotBase64,
          pageSections: scrapeResult.pageSections,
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
          const pipelineStart = Date.now();
          const shouldReuseStructural = Boolean(parsedBody.data.reuseScrape);
          const cachedStructural = shouldReuseStructural
            ? getCachedStructural(cacheKey)
            : null;

          // Chamada 1: Análise Estrutural (reaproveita structuralCache apenas quando reuseScrape: true)
          let structuralRes: {
            result: StructuralAnalysisResult;
            modelUsed: string;
            durationMs: number;
          };

          if (cachedStructural) {
            structuralRes = {
              result: cachedStructural.result,
              modelUsed: cachedStructural.modelUsed,
              durationMs: 0,
            };
            console.log(
              `[Analyze:full] Chamada 1 reaproveitada do structuralCache (${structuralRes.modelUsed}) — indo direto para Chamada 2`
            );
          } else {
            structuralRes = await analyzeStructuralWithGemini({
              ...baseAiInput,
              onFallback: notifyFallbackOnce,
            });
            console.log(
              `[Analyze:full] Chamada 1 (Estrutural JSON, ${scrapeResult.pageSections?.length ?? 1} faixas) concluída em ${(structuralRes.durationMs / 1000).toFixed(1)}s (${structuralRes.modelUsed})`
            );
            if (!scrapeResult.warning) {
              for (const key of new Set([cacheKey, finalCacheKey])) {
                setCachedStructural(key, {
                  result: structuralRes.result,
                  modelUsed: structuralRes.modelUsed,
                  durationMs: structuralRes.durationMs,
                });
              }
            }
          }

          // Libera DNA Visual, Wireframe e Auditoria UX imediatamente via SSE
          send("ai_analysis_complete", {
            ...structuralRes.result,
            redesign_hero: {
              html_tailwind: "",
              design_rationale: structuralRes.result.redesign_hero.design_rationale,
            },
            modelUsed: structuralRes.modelUsed,
          });
          send("status", {
            status: "analyzing_ai",
            message: cachedStructural
              ? "DNA Visual, Wireframe e UX reaproveitados do cache! Gerando HTML do Redesign Completo..."
              : `DNA Visual, Wireframe e UX prontos (${(structuralRes.durationMs / 1000).toFixed(1)}s)! Gerando HTML do Redesign Completo...`,
          });

          // Chamada 2: Redesign HTML puro com APENAS 1 imagem (fullPageScreenshot) + contexto 1:1 do Wireframe/Paleta
          let htmlRes;
          try {
            htmlRes = await generateRedesignHtmlWithGemini({
              ...baseAiInput,
              pageSections: undefined,
              structuralResult: structuralRes.result,
              onFallback: notifyFallbackOnce,
            });
            console.log(
              `[Analyze:full] Chamada 2 (Redesign HTML, 1 imagem) concluída em ${(htmlRes.durationMs / 1000).toFixed(1)}s (${htmlRes.modelUsed})`
            );
          } catch (htmlErr) {
            const totalAiMs = Date.now() - pipelineStart;
            console.log(
              `[Analyze:full] Chamada 2 falhou após ${(totalAiMs / 1000).toFixed(1)}s totais (mantendo 3 abas preenchidas)`
            );
            const { code } = classifyError(htmlErr);
            send("error", {
              code,
              partialAnalysis: true,
              message: describeRedesignFailure(code),
            });
            return;
          }

          isRedesignComplete = !htmlRes.repaired;
          const totalAiMs = Date.now() - pipelineStart;
          console.log(
            `[Analyze:full] Tempo total pipeline sequencial: ${(totalAiMs / 1000).toFixed(1)}s`
          );

          aiResult = {
            ...structuralRes.result,
            redesign_hero: {
              html_tailwind: htmlRes.htmlTailwind,
              design_rationale: structuralRes.result.redesign_hero.design_rationale,
            },
          };
          modelUsed =
            structuralRes.modelUsed === htmlRes.modelUsed
              ? structuralRes.modelUsed
              : `${structuralRes.modelUsed} + ${htmlRes.modelUsed}`;
        } else {
          const singleRes = await analyzeWithGemini({
            ...baseAiInput,
            onFallback: notifyFallbackOnce,
          });
          aiResult = singleRes.result;
          modelUsed = singleRes.modelUsed;
        }

        // Não grava no cache com aviso de bloqueio/login wall nem com redesign reparado,
        // para que uma nova análise possa gerar a versão completa
        if (!scrapeResult.warning && isRedesignComplete) {
          setCachedAnalysis(cacheKey, {
            screenshot: scrapeResult.screenshotBase64,
            fullPageScreenshot: scrapeResult.fullPageScreenshotBase64,
            mobileScreenshot: scrapeResult.mobileScreenshotBase64,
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
