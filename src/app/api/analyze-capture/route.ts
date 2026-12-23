import { analyzeStructuralWithGemini, REQUEST_BUDGET_MS } from "@/lib/ai/client";
import { classifyError } from "@/lib/ai/errors";
import { AnalyzeCaptureRequestSchema } from "@/lib/ai/schema";

// Análise estrutural de uma captura já feita por /api/analyze, com os 60s só para a IA
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const deadlineAt = Date.now() + REQUEST_BUDGET_MS;

  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = AnalyzeCaptureRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    console.error("[AnalyzeCapture] Pedido inválido:", parsed.error.issues.slice(0, 3));
    return Response.json(
      {
        code: "INVALID_REQUEST",
        message: "Não foi possível analisar esta captura. Faça uma nova análise.",
      },
      { status: 400 }
    );
  }

  const { url, title, tiles, sections, captureInfo, domTree, deterministic, accessibility } =
    parsed.data;

  try {
    const { result, modelUsed, durationMs } = await analyzeStructuralWithGemini({
      url,
      title,
      screenshotBase64: "",
      captureTiles: tiles,
      pageAssets: {
        logoUrl: null,
        logoAlt: null,
        sections: sections.map((section) => ({ ...section, images: [] })),
        captureHeight: tiles.reduce((total, tile) => total + tile.height, 0),
      },
      captureInfo,
      domTree,
      deterministic,
      accessibility,
      deadlineAt,
    });
    console.log(
      `[AnalyzeCapture] ${tiles.length} faixas analisadas em ${(durationMs / 1000).toFixed(1)}s (${modelUsed})`
    );
    return Response.json({
      ...result,
      redesign_hero: {
        html_tailwind: "",
        design_rationale: result.redesign_hero.design_rationale,
      },
      modelUsed,
    });
  } catch (error) {
    console.error("[AnalyzeCapture] Erro na análise:", error);
    return Response.json(classifyError(error), { status: 502 });
  }
}
