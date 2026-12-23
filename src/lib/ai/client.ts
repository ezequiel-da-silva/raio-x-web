import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  GeminiAnalysisSchema,
  StructuralAnalysisSchema,
  ConsolidatedBlueprintSchema,
  type AnalysisResult,
  type RedesignPartRequest,
  type StructuralAnalysisResult,
  type ConsolidatedBlueprint,
} from "./schema";
import {
  SYSTEM_PROMPT,
  STRUCTURAL_SYSTEM_PROMPT,
  REDESIGN_PART_SYSTEM_PROMPT,
  BLUEPRINT_SYSTEM_PROMPT,
  buildUserPrompt,
  buildRedesignPartUserPrompt,
  buildBlueprintUserPrompt,
  type BuildUserPromptInput,
  type BlueprintAnalysisRef,
} from "./prompt";
import {
  hasVisibleContent,
  injectLogoUrl,
  removeEmptyActions,
  removeContradictedContrast,
  repairRedesignPart,
  stabilizeVisualDna,
  validateDomSectionIndexes,
} from "./postprocess";
import type { AccessibilityReport } from "@/lib/scraper/browser";

const PRIMARY_GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const DEFAULT_FALLBACK_MODELS = ["gemini-3.8-flash"];
const MODEL_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutos de circuit breaker após 503/429
const modelCooldownUntil = new Map<string, number>();

/** Prazo total de uma requisição, com margem para o limite de 60s das rotas (maxDuration). */
export const REQUEST_BUDGET_MS = 50_000;

/** Tempo mínimo para que valha a pena iniciar uma chamada ao modelo. */
function getMinUsefulMs(label: string): number {
  return label === "redesign_part" ? 15_000 : 10_000;
}

function isModelInCooldown(modelName: string): boolean {
  const until = modelCooldownUntil.get(modelName);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(modelName);
    return false;
  }
  return true;
}

function markModelCooldown(modelName: string): void {
  modelCooldownUntil.set(modelName, Date.now() + MODEL_COOLDOWN_MS);
}

function getModelTimingConfig(
  modelName: string,
  label?: string
): {
  timeoutMs: number;
  retryDelayMs: number;
  maxAttempts: number;
} {
  if (modelName.toLowerCase().includes("flash-lite")) {
    const timeoutMs =
      label === "redesign_part"
        ? 25_000
        : label === "structural"
          ? 28_000
          : 20_000;
    return { timeoutMs, retryDelayMs: 1_000, maxAttempts: 2 };
  }
  return { timeoutMs: 75_000, retryDelayMs: 1_500, maxAttempts: 2 };
}

function getGeminiModelChain(): string[] {
  const envFallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const candidates = Array.from(
    new Set([
      PRIMARY_GEMINI_MODEL,
      ...(envFallbacks.length > 0 ? envFallbacks : DEFAULT_FALLBACK_MODELS),
    ])
  );

  const available = candidates.filter((m) => !isModelInCooldown(m));
  return available.length > 0 ? available : candidates;
}

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY não configurada. Adicione sua chave no arquivo .env.local e reinicie o servidor."
    );
  }

  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey });
  }

  return cachedClient;
}

export type SupportedImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface AnalyzeWithGeminiInput extends BuildUserPromptInput {
  screenshotBase64: string;
  screenshotMimeType?: SupportedImageMimeType;
  fullPageScreenshotBase64?: string;
  pageSections?: string[];
  /** Usado só no pós-processamento; não vai para o prompt. */
  accessibility?: AccessibilityReport;
  /** Instante (epoch ms) em que as chamadas ao modelo devem terminar. */
  deadlineAt?: number;
  onFallback?: (fromModel: string, toModel: string) => void;
}

export interface AnalyzeWithGeminiResponse {
  result: AnalysisResult;
  modelUsed: string;
}

export interface StructuralAnalysisResponse {
  result: StructuralAnalysisResult;
  modelUsed: string;
  durationMs: number;
}

export interface RedesignPartResponse {
  /** HTML autocontido da parte, ainda com o marcador da logo. */
  html: string;
  modelUsed: string;
  durationMs: number;
}

export type RedesignPartErrorCode =
  | "RATE_LIMIT"
  | "DAILY_LIMIT"
  | "TIMEOUT"
  | "OVERLOADED"
  | "UNAVAILABLE"
  | "FAILED";

export class RedesignPartError extends Error {
  constructor(
    readonly code: RedesignPartErrorCode,
    cause: unknown,
    /** Espera pedida pelo Gemini, quando informada. */
    readonly retryAfterMs?: number
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "RedesignPartError";
  }
}

type GeminiPart =
  | { inlineData: { mimeType: string; data: string } }
  | { text: string };

function extractJsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(withoutFences);
}

function stripHtmlCodeFences(rawText: string): string {
  return rawText
    .trim()
    .replace(/^```html\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseGeminiErrorMeta(err: unknown): {
  statusCode: number | null;
  reason: string;
  rawMessage: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  let statusCode: number | null = null;
  // O status do SDK vem antes do texto: "retry in 11.503s" em um 429 pareceria um 503
  const apiStatus = (err as { status?: unknown } | null)?.status;
  if (typeof apiStatus === "number" && [401, 403, 404, 429, 503].includes(apiStatus)) {
    statusCode = apiStatus === 401 ? 403 : apiStatus;
  } else if (rawMessage.includes("503") || rawMessage.includes("UNAVAILABLE")) statusCode = 503;
  else if (rawMessage.includes("429") || rawMessage.includes("RESOURCE_EXHAUSTED")) statusCode = 429;
  else if (rawMessage.includes("404") || lower.includes("not found")) statusCode = 404;
  else if (rawMessage.includes("403") || rawMessage.includes("401")) statusCode = 403;

  let reason = "unknown";
  if (lower.includes("tempo limite") || lower.includes("timeout")) {
    reason = "timeout";
  } else if (statusCode === 503 || lower.includes("high demand") || lower.includes("overloaded")) {
    reason = "high_demand";
  } else if (statusCode === 429 || lower.includes("quota") || lower.includes("rate limit")) {
    reason = "quota_exceeded";
  } else if (statusCode === 404) {
    reason = "model_unavailable";
  } else if (err instanceof z.ZodError) {
    reason = "zod_validation_error";
  } else if (lower.includes("json")) {
    reason = "json_parse_error";
  }

  return { statusCode, reason, rawMessage };
}

/** Lê do erro 429 se o limite é diário e quanto o Gemini pede para esperar. */
function parseQuotaDetails(rawMessage: string): {
  isDaily: boolean;
  retryAfterMs?: number;
} {
  // O corpo do erro pode vir como JSON dentro de JSON, com aspas escapadas
  const text = rawMessage.replace(/\\+"/g, '"');
  const quotaIds = Array.from(text.matchAll(/"quotaId"\s*:\s*"([^"]+)"/g), (m) => m[1]);
  const delay =
    text.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)?.[1] ??
    text.match(/retry in (\d+(?:\.\d+)?)s/i)?.[1];
  return {
    isDaily: quotaIds.some((id) => /per_?day/i.test(id)),
    retryAfterMs: delay ? Math.ceil(Number(delay) * 1000) : undefined,
  };
}

/** Resume as falhas de todos os modelos tentados em um motivo para a fila do navegador. */
function toRedesignPartError(
  err: unknown,
  failures: Map<string, unknown>
): RedesignPartError {
  if (err instanceof Error && err.message.includes("GEMINI_API_KEY")) {
    return new RedesignPartError("UNAVAILABLE", err);
  }

  const metas = Array.from(failures.values(), parseGeminiErrorMeta);
  const quotas = metas
    .filter((meta) => meta.reason === "quota_exceeded")
    .map((meta) => parseQuotaDetails(meta.rawMessage));

  // Basta um modelo com limite por minuto para que esperar resolva
  const perMinute = quotas.filter((quota) => !quota.isDaily);
  if (perMinute.length > 0) {
    const delays = perMinute.flatMap((quota) => quota.retryAfterMs ?? []);
    return new RedesignPartError(
      "RATE_LIMIT",
      err,
      delays.length > 0 ? Math.min(...delays) : undefined
    );
  }
  if (quotas.length > 0 && quotas.length === metas.length) {
    return new RedesignPartError("DAILY_LIMIT", err);
  }

  const reasons = metas.map((meta) => meta.reason);
  if (reasons.includes("high_demand")) return new RedesignPartError("OVERLOADED", err);
  if (reasons.includes("timeout")) return new RedesignPartError("TIMEOUT", err);
  return new RedesignPartError("FAILED", err);
}

function buildImageParts(input: AnalyzeWithGeminiInput, textPrompt: string): GeminiPart[] {
  const parts: GeminiPart[] = [];
  const hasSections = Boolean(input.pageSections && input.pageSections.length > 0);

  if (hasSections && input.pageSections) {
    input.pageSections.forEach((sectionBase64, idx) => {
      const startY = idx * 1200;
      const endY = (idx + 1) * 1200;
      parts.push({
        text: `Seção ${idx + 1} de ${input.pageSections!.length} (faixa vertical ${startY}px–${endY}px):`,
      });
      parts.push({
        inlineData: {
          mimeType: "image/jpeg",
          data: sectionBase64,
        },
      });
    });
  } else {
    parts.push({
      inlineData: {
        mimeType: input.screenshotMimeType ?? "image/jpeg",
        data: input.screenshotBase64,
      },
    });

    if (input.fullPageScreenshotBase64) {
      parts.push({
        inlineData: {
          mimeType: "image/jpeg",
          data: input.fullPageScreenshotBase64,
        },
      });
    }
  }

  parts.push({ text: textPrompt });
  return parts;
}

/** Ajustes determinísticos comuns às análises Rápida, Completa e por upload. */
function refineAnalysis<T extends StructuralAnalysisResult>(
  result: T,
  input: AnalyzeWithGeminiInput
): T {
  const cleaned = removeContradictedContrast(
    removeEmptyActions(result),
    input.deterministic,
    input.accessibility
  );
  return {
    ...cleaned,
    visual_dna: stabilizeVisualDna(cleaned.visual_dna, input.deterministic),
    wireframe_blocks: validateDomSectionIndexes(
      cleaned.wireframe_blocks,
      input.pageAssets?.sections
    ),
  };
}

interface RunGeminiChainOptions {
  label: string;
  parts: GeminiPart[];
  systemInstruction: string;
  responseMimeType: "application/json" | "text/plain";
  responseJsonSchema?: unknown;
  maxOutputTokens?: number;
  timeoutMs?: number;
  deadlineAt?: number;
  onFallback?: (fromModel: string, toModel: string) => void;
  /** Recebe cada falha; a exceção final traz só a mais relevante delas. */
  onAttemptFailure?: (model: string, err: unknown) => void;
}

async function runGeminiChain({
  label,
  parts,
  systemInstruction,
  responseMimeType,
  responseJsonSchema,
  maxOutputTokens,
  timeoutMs,
  deadlineAt = Number.POSITIVE_INFINITY,
  onFallback,
  onAttemptFailure,
}: RunGeminiChainOptions): Promise<{
  text: string;
  modelUsed: string;
  durationMs: number;
  finishReason: string | null;
}> {
  const startedAt = Date.now();
  const ai = getGeminiClient();
  const modelChain = getGeminiModelChain();
  let response;
  let usedModel = modelChain[0];
  let lastError: unknown;
  let priorityError: { rank: number; err: unknown } | null = null;

  const getErrorPriority = (reason: string): number => {
    if (reason === "quota_exceeded") return 3;
    if (reason === "high_demand") return 2;
    if (reason === "timeout") return 2;
    if (reason === "model_unavailable") return 1;
    return 2;
  };

  const minUsefulMs = getMinUsefulMs(label);
  const remainingMs = () => deadlineAt - Date.now();
  const assertTimeLeft = () => {
    if (remainingMs() >= minUsefulMs) return;
    console.error(`[Gemini:${label}] Orçamento de tempo esgotado`, {
      remainingMs: Math.max(0, remainingMs()),
      lastReason: lastError ? parseGeminiErrorMeta(lastError).reason : null,
    });
    throw new Error("Tempo limite da análise atingido antes de o Gemini responder.", {
      cause: lastError,
    });
  };

  const callModelWithTimeout = async (
    modelName: string,
    includeThinkingBudgetZero: boolean,
    maxTimeoutMs: number
  ) => {
    const effectiveTimeoutMs = Math.min(maxTimeoutMs, remainingMs());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new Error(
            `Tempo limite de ${Math.round(effectiveTimeoutMs / 1000)}s excedido ao aguardar resposta do modelo ${modelName}.`
          )
        );
      }, effectiveTimeoutMs);
    });

    try {
      return await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction,
            responseMimeType,
            ...(responseJsonSchema ? { responseJsonSchema } : {}),
            temperature: 0.35,
            ...(maxOutputTokens ? { maxOutputTokens } : {}),
            ...(includeThinkingBudgetZero
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {}),
          },
        }),
        timeoutPromise,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  for (let modelIdx = 0; modelIdx < modelChain.length; modelIdx += 1) {
    const modelName = modelChain[modelIdx];
    const hasNextModel = modelIdx < modelChain.length - 1;
    const timing = getModelTimingConfig(modelName, label);
    const effectiveTimeoutMs = timeoutMs ?? timing.timeoutMs;
    // No último modelo da cadeia, concedemos 1 tentativa extra com backoff+jitter para absorver picos 503
    const maxAttempts = !hasNextModel ? timing.maxAttempts + 1 : timing.maxAttempts;
    let useThinkingBudgetZero = true;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      assertTimeLeft();
      try {
        response = await callModelWithTimeout(
          modelName,
          useThinkingBudgetZero,
          effectiveTimeoutMs
        );
        usedModel = modelName;
        break;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const lowerMsg = rawMsg.toLowerCase();

        if (
          useThinkingBudgetZero &&
          (lowerMsg.includes("thinking") || lowerMsg.includes("invalid_argument"))
        ) {
          useThinkingBudgetZero = false;
          assertTimeLeft();
          try {
            response = await callModelWithTimeout(
              modelName,
              false,
              effectiveTimeoutMs
            );
            usedModel = modelName;
            break;
          } catch (retryErr) {
            err = retryErr;
          }
        }

        lastError = err;
        onAttemptFailure?.(modelName, err);
        const meta = parseGeminiErrorMeta(err);
        const rank = getErrorPriority(meta.reason);
        if (!priorityError || rank > priorityError.rank) {
          priorityError = { rank, err };
        }

        const isTransient503 = meta.reason === "high_demand";
        const isFallbackable =
          meta.reason === "quota_exceeded" ||
          meta.reason === "model_unavailable" ||
          meta.reason === "timeout";

        const backoffMs =
          timing.retryDelayMs * Math.pow(2, attempt - 1) +
          Math.floor(Math.random() * 400);
        // Só insiste no mesmo modelo se ainda sobrar tempo útil para o reserva
        const neededMs = backoffMs + minUsefulMs * (hasNextModel ? 2 : 1);
        if (isTransient503 && attempt < maxAttempts && remainingMs() >= neededMs) {
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }

        // Ativa circuit breaker de 2 min para modelos com 503/429 esgotados
        if (meta.reason === "high_demand" || meta.reason === "quota_exceeded") {
          markModelCooldown(modelName);
        }

        if ((isTransient503 || isFallbackable) && hasNextModel) {
          assertTimeLeft();
          const nextModel = modelChain[modelIdx + 1];
          console.error(`[Gemini:${label}] Falha no modelo; acionando fallback`, {
            model: modelName,
            nextModel,
            statusCode: meta.statusCode,
            reason: meta.reason,
            cooldownSec:
              meta.reason === "high_demand" || meta.reason === "quota_exceeded"
                ? Math.round(MODEL_COOLDOWN_MS / 1000)
                : 0,
            rawMessage: meta.rawMessage.slice(0, 220),
          });
          onFallback?.(modelName, nextModel);
          break;
        }

        console.error(`[Gemini:${label}] Cadeia de modelos esgotada ou erro fatal`, {
          model: modelName,
          attempt,
          statusCode: meta.statusCode,
          reason: meta.reason,
          rawMessage: meta.rawMessage.slice(0, 300),
        });
        throw priorityError ? priorityError.err : err;
      }
    }

    if (response) break;
  }

  if (!response) {
    if (priorityError) throw priorityError.err;
    if (lastError) throw lastError;
    throw new Error("Não foi possível obter resposta do modelo Gemini.");
  }

  const text = response.text;
  if (!text) {
    console.error(`[Gemini:${label}] Resposta vazia`, {
      model: usedModel,
      reason: "empty_response",
    });
    throw new Error("O modelo Gemini retornou uma resposta vazia.");
  }

  const finishReason = response.candidates?.[0]?.finishReason
    ? String(response.candidates[0].finishReason)
    : null;

  return {
    text,
    modelUsed: usedModel,
    durationMs: Date.now() - startedAt,
    finishReason,
  };
}

/**
 * Chamada única (usada no modo "fold" e no upload manual de screenshot).
 */
export async function analyzeWithGemini(
  input: AnalyzeWithGeminiInput
): Promise<AnalyzeWithGeminiResponse> {
  const hasSections = Boolean(input.pageSections && input.pageSections.length > 0);
  const isFullAnalysis = Boolean(input.fullPageScreenshotBase64 || hasSections);

  const userPrompt = buildUserPrompt({
    ...input,
    hasFullPageScreenshot: isFullAnalysis,
    pageSectionCount: input.pageSections?.length ?? 0,
    domSections: input.pageAssets?.sections,
  });

  const parts = buildImageParts(input, userPrompt);
  const responseJsonSchema = z.toJSONSchema(GeminiAnalysisSchema);

  const { text, modelUsed } = await runGeminiChain({
    label: "single",
    parts,
    systemInstruction: SYSTEM_PROMPT,
    responseMimeType: "application/json",
    responseJsonSchema,
    maxOutputTokens: isFullAnalysis ? 6144 : undefined,
    deadlineAt: input.deadlineAt,
    onFallback: input.onFallback,
  });

  let parsedJson: unknown;
  try {
    parsedJson = extractJsonPayload(text);
  } catch (err) {
    console.error("[Gemini:single] Erro ao interpretar JSON retornado", {
      model: modelUsed,
      reason: "json_parse_error",
      rawMessage: err instanceof Error ? err.message : String(err),
      preview: text.slice(0, 200),
    });
    throw new Error("Não foi possível interpretar o JSON retornado pelo modelo Gemini.");
  }

  try {
    const parsed = refineAnalysis(GeminiAnalysisSchema.parse(parsedJson), input);
    const result: AnalysisResult = {
      ...parsed,
      redesign_hero: {
        ...parsed.redesign_hero,
        html_tailwind: injectLogoUrl(
          parsed.redesign_hero.html_tailwind,
          input.pageAssets?.logoUrl
        ),
      },
    };
    return { result, modelUsed };
  } catch (err) {
    console.error("[Gemini:single] Erro de validação Zod na resposta", {
      model: modelUsed,
      reason: "zod_validation_error",
      rawMessage: err instanceof Error ? err.message.slice(0, 300) : String(err),
    });
    throw err;
  }
}

/**
 * Chamada 1 (Modo "full"): JSON leve sem HTML de redesign — libera DNA Visual, Wireframe e Auditoria UX rapidamente.
 */
export async function analyzeStructuralWithGemini(
  input: AnalyzeWithGeminiInput
): Promise<StructuralAnalysisResponse> {
  const userPrompt = buildUserPrompt({
    ...input,
    pageAssets: undefined,
    domSections: input.pageAssets?.sections,
    hasFullPageScreenshot: true,
    pageSectionCount: input.pageSections?.length ?? 0,
  });

  const parts = buildImageParts(input, userPrompt);
  const responseJsonSchema = z.toJSONSchema(StructuralAnalysisSchema);

  const { text, modelUsed, durationMs } = await runGeminiChain({
    label: "structural",
    parts,
    systemInstruction: STRUCTURAL_SYSTEM_PROMPT,
    responseMimeType: "application/json",
    responseJsonSchema,
    maxOutputTokens: 4096,
    deadlineAt: input.deadlineAt,
    onFallback: input.onFallback,
  });

  let parsedJson: unknown;
  try {
    parsedJson = extractJsonPayload(text);
  } catch (err) {
    console.error("[Gemini:structural] Erro ao interpretar JSON retornado", {
      model: modelUsed,
      reason: "json_parse_error",
      rawMessage: err instanceof Error ? err.message : String(err),
      preview: text.slice(0, 200),
    });
    throw new Error("Não foi possível interpretar o JSON estrutural retornado pelo Gemini.");
  }

  try {
    const result = refineAnalysis(StructuralAnalysisSchema.parse(parsedJson), input);
    return { result, modelUsed, durationMs };
  } catch (err) {
    console.error("[Gemini:structural] Erro de validação Zod na resposta", {
      model: modelUsed,
      reason: "zod_validation_error",
      rawMessage: err instanceof Error ? err.message.slice(0, 300) : String(err),
    });
    throw err;
  }
}

/**
 * Modo "full": HTML puro de uma parte (1 ou 2 blocos), com o recorte da captura quando houver.
 * Lança `RedesignPartError`, que diz à fila do navegador se vale esperar, repetir ou parar.
 */
export async function generateRedesignPartWithGemini(
  request: RedesignPartRequest,
  deadlineAt?: number
): Promise<RedesignPartResponse> {
  const failures = new Map<string, unknown>();
  const label = `parte ${request.part.number}/${request.part.total}`;

  try {
    const { text, modelUsed, durationMs, finishReason } = await runGeminiChain({
      label: "redesign_part",
      parts: [
        ...(request.crop
          ? [{ inlineData: { mimeType: "image/jpeg", data: request.crop } }]
          : []),
        { text: buildRedesignPartUserPrompt(request) },
      ],
      systemInstruction: REDESIGN_PART_SYSTEM_PROMPT,
      responseMimeType: "text/plain",
      maxOutputTokens: 6144,
      deadlineAt,
      onAttemptFailure: (model, err) => failures.set(model, err),
    });

    const rawHtml = stripHtmlCodeFences(text);
    if (!/<[a-z]/i.test(rawHtml) || !hasVisibleContent(rawHtml)) {
      console.error("[Gemini:redesign_part] HTML inválido ou vazio", {
        label,
        model: modelUsed,
        preview: text.slice(0, 160),
      });
      throw new Error("O modelo Gemini não retornou um HTML válido para a parte.");
    }

    const { html, repaired } = repairRedesignPart(rawHtml, {
      isLastPart: request.part.number === request.part.total,
      title: request.page.title,
      url: request.page.url,
      hasLogo: request.has_logo,
      surfaceColor: request.style.palette.surface,
      textColor: request.style.palette.text,
    });
    console.log("[Gemini:redesign_part]", {
      label,
      model: modelUsed,
      durationSec: Number((durationMs / 1000).toFixed(1)),
      htmlLength: rawHtml.length,
      hasCrop: Boolean(request.crop),
      repaired,
      finishReason,
    });
    return { html, modelUsed, durationMs };
  } catch (err) {
    throw toRedesignPartError(err, failures);
  }
}

export interface ConsolidatedBlueprintResponse {
  result: ConsolidatedBlueprint;
  modelUsed: string;
  durationMs: number;
}

/**
 * Gera um Blueprint Consolidado (A + B) usando apenas dados estruturados (sem imagens) para resposta rápida.
 */
export async function generateConsolidatedBlueprintWithGemini(input: {
  analysisA: BlueprintAnalysisRef;
  analysisB: BlueprintAnalysisRef;
  deadlineAt?: number;
}): Promise<ConsolidatedBlueprintResponse> {
  const userPrompt = buildBlueprintUserPrompt(input.analysisA, input.analysisB);
  const responseJsonSchema = z.toJSONSchema(ConsolidatedBlueprintSchema);

  const { text, modelUsed, durationMs } = await runGeminiChain({
    label: "blueprint",
    parts: [{ text: userPrompt }],
    systemInstruction: BLUEPRINT_SYSTEM_PROMPT,
    responseMimeType: "application/json",
    responseJsonSchema,
    maxOutputTokens: 4096,
    deadlineAt: input.deadlineAt,
  });

  let parsedJson: unknown;
  try {
    parsedJson = extractJsonPayload(text);
  } catch (err) {
    console.error("[Gemini:blueprint] Erro ao interpretar JSON retornado", {
      model: modelUsed,
      reason: "json_parse_error",
      rawMessage: err instanceof Error ? err.message : String(err),
      preview: text.slice(0, 200),
    });
    throw new Error("Não foi possível interpretar o JSON do Blueprint retornado pelo Gemini.");
  }

  try {
    const result = ConsolidatedBlueprintSchema.parse(parsedJson);
    return { result, modelUsed, durationMs };
  } catch (err) {
    console.error("[Gemini:blueprint] Erro de validação Zod no Blueprint", {
      model: modelUsed,
      reason: "zod_validation_error",
      rawMessage: err instanceof Error ? err.message.slice(0, 300) : String(err),
    });
    throw err;
  }
}
