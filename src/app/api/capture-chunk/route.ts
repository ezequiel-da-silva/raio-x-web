import { classifyError } from "@/lib/ai/errors";
import { CaptureChunkRequestSchema } from "@/lib/ai/schema";
import { capturePageChunk, CapturePhaseError, PageChangedError } from "@/lib/scraper/browser";

// Página inteira em uma visita; se faltar tempo ou espaço, o navegador salva e pede o restante
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = CaptureChunkRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    console.error("[CaptureChunk] Pedido inválido:", parsed.error.issues.slice(0, 3));
    return Response.json(
      { code: "INVALID_REQUEST", message: "Pedido de captura inválido. Comece uma nova análise." },
      { status: 400 }
    );
  }

  try {
    const result = await capturePageChunk(parsed.data);
    return Response.json(result);
  } catch (error) {
    if (error instanceof PageChangedError) {
      return Response.json(
        {
          code: "PAGE_CHANGED",
          message:
            "A página mudou desde a primeira parte da captura (pode ser outra versão dela). Comece uma nova análise.",
        },
        { status: 409 }
      );
    }
    const phase = error instanceof CapturePhaseError ? error.phase : undefined;
    console.error(`[CaptureChunk] Erro na etapa "${phase ?? "desconhecida"}":`, error);
    return Response.json({ ...classifyError(error), phase }, { status: 502 });
  }
}
