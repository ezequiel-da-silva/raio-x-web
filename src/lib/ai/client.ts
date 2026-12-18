import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AnalysisResultSchema, type AnalysisResult } from "./schema";
import {
  SYSTEM_PROMPT,
  buildUserPrompt,
  type BuildUserPromptInput,
} from "./prompt";

const PRIMARY_GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const DEFAULT_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

function getGeminiModelChain(): string[] {
  const envFallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const candidates = [
    PRIMARY_GEMINI_MODEL,
    ...(envFallbacks.length > 0 ? envFallbacks : DEFAULT_FALLBACK_MODELS),
  ];

  return Array.from(new Set(candidates));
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
}

function extractJsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(withoutFences);
}

export async function analyzeWithGemini(
  input: AnalyzeWithGeminiInput
): Promise<AnalysisResult> {
  const ai = getGeminiClient();
  const hasSections = Boolean(input.pageSections && input.pageSections.length > 0);
  const isFullAnalysis = Boolean(input.fullPageScreenshotBase64 || hasSections);

  const userPrompt = buildUserPrompt({
    ...input,
    hasFullPageScreenshot: isFullAnalysis,
    pageSectionCount: input.pageSections?.length ?? 0,
  });
  const responseJsonSchema = z.toJSONSchema(AnalysisResultSchema);

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { text: string }
  > = [];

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

  parts.push({ text: userPrompt });

  const modelChain = getGeminiModelChain();
  let response;
  let lastError: unknown;

  for (let modelIdx = 0; modelIdx < modelChain.length; modelIdx += 1) {
    const modelName = modelChain[modelIdx];
    const hasNextModel = modelIdx < modelChain.length - 1;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: "user",
              parts,
            },
          ],
          config: {
            systemInstruction: SYSTEM_PROMPT,
            responseMimeType: "application/json",
            responseJsonSchema,
            temperature: 0.35,
            ...(isFullAnalysis ? { maxOutputTokens: 8192 } : {}),
          },
        });
        break;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const lower = msg.toLowerCase();

        const isTransient503 =
          msg.includes("503") ||
          msg.includes("UNAVAILABLE") ||
          lower.includes("high demand") ||
          lower.includes("overloaded");

        const isQuotaOrUnavailableModel =
          msg.includes("429") ||
          msg.includes("RESOURCE_EXHAUSTED") ||
          lower.includes("quota") ||
          lower.includes("rate limit") ||
          msg.includes("404") ||
          lower.includes("not found");

        if (isTransient503 && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }

        if ((isTransient503 || isQuotaOrUnavailableModel) && hasNextModel) {
          console.warn(
            `[Gemini] Modelo "${modelName}" falhou (${msg.slice(0, 120)}). Tentando fallback "${modelChain[modelIdx + 1]}"...`
          );
          break;
        }

        throw err;
      }
    }

    if (response) break;
  }

  if (!response) {
    if (lastError) throw lastError;
    throw new Error("Não foi possível obter resposta do modelo Gemini.");
  }

  const text = response.text;
  if (!text) {
    throw new Error("O modelo Gemini retornou uma resposta vazia.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = extractJsonPayload(text);
  } catch {
    throw new Error(
      "Não foi possível interpretar o JSON retornado pelo modelo Gemini."
    );
  }

  return AnalysisResultSchema.parse(parsedJson);
}
