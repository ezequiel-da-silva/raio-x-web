import { z } from "zod";
import { analyzeWithGemini } from "@/lib/ai/client";
import type { AnalysisResult } from "@/lib/ai/schema";
import {
  runDeterministicAnalysis,
  type DeterministicAnalysis,
} from "@/lib/analyzer/deterministic";
import {
  normalizeTargetUrl,
  scrapePage,
  type AnalysisMode,
} from "@/lib/scraper/browser";

const RequestBodySchema = z.object({
  url: z.string().min(1, "Informe uma URL para análise."),
  mode: z.enum(["fold", "full"]).default("fold"),
});

interface CachedAnalysisEntry {
  screenshot: string;
  fullPageScreenshot?: string;
  mobileScreenshot?: string;
  title: string;
  finalUrl: string;
  deterministic: DeterministicAnalysis;
  aiResult: AnalysisResult;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const MAX_CACHE_ENTRIES = 50;
const analysisCache = new Map<string, CachedAnalysisEntry>();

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

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function classifyError(error: unknown): { code: string; message: string } {
  if (error instanceof z.ZodError) {
    const firstIssue = error.issues[0];
    return {
      code: "VALIDATION_ERROR",
      message: firstIssue?.message || "Dados de entrada ou resposta da IA inválidos.",
    };
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes("url") ||
    lower.includes("domínio") ||
    lower.includes("protocolo") ||
    lower.includes("ssrf") ||
    lower.includes("ip")
  ) {
    return { code: "INVALID_URL", message: rawMessage };
  }

  if (lower.includes("timeout") || lower.includes("tempo limite")) {
    return {
      code: "TIMEOUT",
      message:
        rawMessage ||
        "Tempo limite excedido ao carregar a página. Tente novamente ou teste outra URL.",
    };
  }

  if (lower.includes("gemini_api_key")) {
    return { code: "MISSING_API_KEY", message: rawMessage };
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
        "O servidor de IA do Gemini está com alta demanda no momento. Isso costuma ser temporário — aguarde alguns segundos e clique em Analisar novamente.",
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
        "Não foi possível concluir a análise com a IA do Gemini. Verifique sua chave de API ou tente novamente em alguns instantes.",
    };
  }

  if (lower.includes("executable doesn't exist") || lower.includes("playwright")) {
    return {
      code: "SCRAPER_ERROR",
      message:
        "Erro ao iniciar o Chromium do Playwright. Execute `npx playwright install chromium` no servidor.",
    };
  }

  return {
    code: "INTERNAL_ERROR",
    message: rawMessage || "Erro inesperado durante a análise do site.",
  };
}

export async function POST(request: Request): Promise<Response> {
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
            title: cached.title,
            finalUrl: cached.finalUrl,
            cached: true,
          });

          send("deterministic", cached.deterministic);
          send("ai_complete", cached.aiResult);
          return;
        }

        // 1. status: scraping
        send("status", {
          status: "scraping",
          message:
            mode === "full"
              ? "Abrindo site em Chromium headless (1440×900), capturando faixas até 6000px e visão Mobile (390px)..."
              : "Abrindo site em Chromium headless (1440×900) e removendo overlays...",
        });

        const scrapeResult = await scrapePage(normalizedUrl, mode);

        // 2. event: screenshot
        send("screenshot", {
          screenshot: scrapeResult.screenshotBase64,
          fullPageScreenshot: scrapeResult.fullPageScreenshotBase64,
          mobileScreenshot: scrapeResult.mobileScreenshotBase64,
          title: scrapeResult.title,
          finalUrl: scrapeResult.finalUrl,
          warning: scrapeResult.warning,
        });

        // 3. event: deterministic
        const deterministic = runDeterministicAnalysis(scrapeResult);
        send("deterministic", deterministic);

        // Etapa intermediária antes da resposta da IA
        send("status", {
          status: "analyzing_ai",
          message:
            mode === "full"
              ? "Analisando todas as seções capturadas com Gemini..."
              : "Gerando DNA visual, wireframe, auditoria de UX e redesign com Gemini...",
        });

        // 4. event: ai_complete
        const aiResult = await analyzeWithGemini({
          url: scrapeResult.finalUrl,
          title: scrapeResult.title,
          screenshotBase64: scrapeResult.screenshotBase64,
          fullPageScreenshotBase64: scrapeResult.fullPageScreenshotBase64,
          pageSections: scrapeResult.pageSections,
          domTree: scrapeResult.domTree,
          deterministic,
        });

        // Não grava no cache quando houver aviso de bloqueio/redirect/login wall
        if (!scrapeResult.warning) {
          setCachedAnalysis(cacheKey, {
            screenshot: scrapeResult.screenshotBase64,
            fullPageScreenshot: scrapeResult.fullPageScreenshotBase64,
            mobileScreenshot: scrapeResult.mobileScreenshotBase64,
            title: scrapeResult.title,
            finalUrl: scrapeResult.finalUrl,
            deterministic,
            aiResult,
          });
        }

        send("ai_complete", aiResult);
      } catch (error) {
        // 5. event: error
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
