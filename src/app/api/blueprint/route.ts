import { z } from "zod";
import {
  generateConsolidatedBlueprintWithGemini,
  REQUEST_BUDGET_MS,
} from "@/lib/ai/client";
import { AnalysisResultSchema } from "@/lib/ai/schema";

// Geração do Blueprint via Gemini pode ultrapassar o timeout padrão serverless
export const maxDuration = 60;

const BlueprintRefSchema = z.object({
  url: z.string().min(1),
  title: z.string().default(""),
  result: AnalysisResultSchema.pick({
    metadata: true,
    visual_dna: true,
    wireframe_blocks: true,
    ux_audit: true,
  }),
  deterministic: z
    .object({
      fonts: z.array(z.string()).default([]),
      borderRadii: z.array(z.string()).default([]),
    })
    .optional(),
});

const RequestBodySchema = z.object({
  analysisA: BlueprintRefSchema,
  analysisB: BlueprintRefSchema,
});

function formatBlueprintError(err: unknown): { status: number; error: string } {
  if (err instanceof z.ZodError) {
    return {
      status: 502,
      error: "A IA retornou um Blueprint em formato inesperado. Tente novamente.",
    };
  }

  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("gemini_api_key")) {
    return {
      status: 500,
      error: "A geração com IA está indisponível no momento. Tente novamente mais tarde.",
    };
  }
  if (raw.includes("429") || raw.includes("RESOURCE_EXHAUSTED") || lower.includes("quota")) {
    return {
      status: 429,
      error: "Limite de cota da API do Gemini atingido no momento. Aguarde alguns instantes e tente novamente.",
    };
  }
  if (raw.includes("503") || raw.includes("UNAVAILABLE") || lower.includes("high demand")) {
    return {
      status: 503,
      error: "O servidor de IA do Gemini está com alta demanda no momento. Tente novamente em alguns segundos.",
    };
  }
  if (lower.includes("tempo limite") || lower.includes("timeout")) {
    return {
      status: 504,
      error: "Tempo limite excedido ao gerar o Blueprint Consolidado. Clique para tentar novamente.",
    };
  }

  return {
    status: 500,
    error: "Não foi possível gerar o Blueprint Consolidado com o Gemini. Tente novamente.",
  };
}

export async function POST(request: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json(
      { error: "Corpo da requisição inválido. Envie { analysisA, analysisB }." },
      { status: 400 }
    );
  }

  const parsed = RequestBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Envie duas análises válidas (analysisA e analysisB).",
      },
      { status: 400 }
    );
  }

  const startedAt = Date.now();
  try {
    const { result, modelUsed } = await generateConsolidatedBlueprintWithGemini({
      analysisA: parsed.data.analysisA,
      analysisB: parsed.data.analysisB,
      deadlineAt: startedAt + REQUEST_BUDGET_MS,
    });

    console.log(
      `[Blueprint] Concluído em ${((Date.now() - startedAt) / 1000).toFixed(1)}s (${modelUsed})`
    );

    return Response.json({ ...result, modelUsed });
  } catch (err) {
    console.error("[Blueprint] Erro na geração:", err);
    const { status, error } = formatBlueprintError(err);
    return Response.json({ error }, { status });
  }
}
