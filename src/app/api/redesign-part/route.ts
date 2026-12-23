import {
  generateRedesignPartWithGemini,
  REQUEST_BUDGET_MS,
  RedesignPartError,
  type RedesignPartErrorCode,
} from "@/lib/ai/client";
import { RedesignPartRequestSchema } from "@/lib/ai/schema";

// Cada parte tem prazo próprio; a rota não guarda estado entre requisições
export const maxDuration = 60;

const ERROR_STATUS: Record<RedesignPartErrorCode, number> = {
  RATE_LIMIT: 429,
  DAILY_LIMIT: 429,
  TIMEOUT: 504,
  OVERLOADED: 503,
  UNAVAILABLE: 500,
  FAILED: 502,
};

export async function POST(request: Request): Promise<Response> {
  const deadlineAt = Date.now() + REQUEST_BUDGET_MS;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ code: "INVALID_REQUEST" }, { status: 400 });
  }

  const parsed = RedesignPartRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    console.error("[RedesignPart] Pedido inválido:", parsed.error.issues.slice(0, 3));
    return Response.json({ code: "INVALID_REQUEST" }, { status: 400 });
  }

  try {
    const { html, modelUsed } = await generateRedesignPartWithGemini(
      parsed.data,
      deadlineAt
    );
    return Response.json({ html, modelUsed });
  } catch (err) {
    console.error("[RedesignPart] Erro na geração:", err);
    // As mensagens ao usuário ficam na fila do navegador, que decide entre esperar e parar
    const code = err instanceof RedesignPartError ? err.code : "FAILED";
    const retryAfterMs = err instanceof RedesignPartError ? err.retryAfterMs : undefined;
    return Response.json({ code, retryAfterMs }, { status: ERROR_STATUS[code] });
  }
}
