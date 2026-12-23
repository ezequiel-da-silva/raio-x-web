import { classifyError } from "@/lib/ai/errors";
import { CaptureChunkRequestSchema } from "@/lib/ai/schema";
import { capturePageChunk, PageChangedError } from "@/lib/scraper/browser";

// Um lote da captura; o navegador pede o próximo e salva cada um antes de pedir o seguinte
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
    console.error("[CaptureChunk] Erro na captura do lote:", error);
    return Response.json(classifyError(error), { status: 502 });
  }
}
