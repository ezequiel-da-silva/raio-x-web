import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AnalysisResultSchema, type AnalysisResult } from "./schema";
import {
  SYSTEM_PROMPT,
  buildUserPrompt,
  type BuildUserPromptInput,
} from "./prompt";

const GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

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
  const userPrompt = buildUserPrompt({
    ...input,
    hasFullPageScreenshot: Boolean(input.fullPageScreenshotBase64),
  });
  const responseJsonSchema = z.toJSONSchema(AnalysisResultSchema);

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { text: string }
  > = [
    {
      inlineData: {
        mimeType: input.screenshotMimeType ?? "image/jpeg",
        data: input.screenshotBase64,
      },
    },
  ];

  if (input.fullPageScreenshotBase64) {
    parts.push({
      inlineData: {
        mimeType: "image/jpeg",
        data: input.fullPageScreenshotBase64,
      },
    });
  }

  parts.push({ text: userPrompt });

  let response;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      response = await ai.models.generateContent({
        model: GEMINI_MODEL,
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
        },
      });
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient503 =
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.toLowerCase().includes("high demand") ||
        msg.toLowerCase().includes("overloaded");

      if (isTransient503 && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1800));
        continue;
      }
      throw err;
    }
  }

  if (!response) {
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
