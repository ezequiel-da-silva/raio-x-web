import {
  analyzeWithGemini,
  REQUEST_BUDGET_MS,
  type SupportedImageMimeType,
} from "@/lib/ai/client";
import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";

// Upload de print + chamada Gemini podem ultrapassar o timeout padrão serverless
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = new Set<SupportedImageMimeType>([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const EMPTY_DETERMINISTIC: DeterministicAnalysis = {
  dominantColors: [],
  fonts: [],
  fontSizes: [],
  borderRadii: [],
  elementsAnalyzed: 0,
  summary: "Análise 100% visual a partir de screenshot enviado manualmente.",
};

export async function POST(request: Request): Promise<Response> {
  const deadlineAt = Date.now() + REQUEST_BUDGET_MS;
  try {
    const contentType = request.headers.get("content-type") || "";
    let screenshotBase64 = "";
    let screenshotMimeType: SupportedImageMimeType = "image/jpeg";
    let labelUrl = "";
    let title = "Screenshot enviado manualmente";

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const image = formData.get("image");
      const rawUrl = formData.get("url");

      if (typeof rawUrl === "string" && rawUrl.trim()) {
        labelUrl = rawUrl.trim();
      }

      if (!(image instanceof File)) {
        return Response.json(
          { error: "Envie uma imagem no campo 'image' (PNG, JPEG ou WebP)." },
          { status: 400 }
        );
      }

      if (!ALLOWED_MIME_TYPES.has(image.type as SupportedImageMimeType)) {
        return Response.json(
          { error: "Formato não suportado. Use PNG, JPEG ou WebP." },
          { status: 400 }
        );
      }

      if (image.size > MAX_IMAGE_BYTES) {
        return Response.json(
          { error: "A imagem excede o limite máximo de 5 MB." },
          { status: 400 }
        );
      }

      const arrayBuffer = await image.arrayBuffer();
      screenshotBase64 = Buffer.from(arrayBuffer).toString("base64");
      screenshotMimeType = image.type as SupportedImageMimeType;
      if (image.name) {
        title = image.name;
      }
    } else if (contentType.includes("application/json")) {
      const body = (await request.json()) as {
        image?: string;
        mimeType?: string;
        url?: string;
        title?: string;
      };

      if (!body.image || typeof body.image !== "string") {
        return Response.json(
          { error: "Informe o campo 'image' em base64." },
          { status: 400 }
        );
      }

      const dataUrlMatch = body.image.match(
        /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i
      );
      if (dataUrlMatch) {
        screenshotMimeType = dataUrlMatch[1].toLowerCase() as SupportedImageMimeType;
        screenshotBase64 = dataUrlMatch[2];
      } else {
        screenshotBase64 = body.image.trim();
        if (
          body.mimeType &&
          ALLOWED_MIME_TYPES.has(body.mimeType as SupportedImageMimeType)
        ) {
          screenshotMimeType = body.mimeType as SupportedImageMimeType;
        }
      }

      const approxBytes = Math.ceil((screenshotBase64.length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        return Response.json(
          { error: "A imagem excede o limite máximo de 5 MB." },
          { status: 400 }
        );
      }

      if (typeof body.url === "string" && body.url.trim()) {
        labelUrl = body.url.trim();
      }
      if (typeof body.title === "string" && body.title.trim()) {
        title = body.title.trim();
      }
    } else {
      return Response.json(
        { error: "Envie multipart/form-data com 'image' ou JSON com base64." },
        { status: 400 }
      );
    }

    const { result: aiResult, modelUsed } = await analyzeWithGemini({
      url: labelUrl || "upload://screenshot-manual",
      title,
      screenshotBase64,
      screenshotMimeType,
      domTree: [],
      deterministic: EMPTY_DETERMINISTIC,
      deadlineAt,
    });

    return Response.json({ ...aiResult, modelUsed });
  } catch (err) {
    console.error("[AnalyzeImage] Erro na análise:", err);
    const raw = err instanceof Error ? err.message : String(err);
    const lower = raw.toLowerCase();
    let message = "Não foi possível analisar a imagem enviada. Tente novamente em alguns instantes.";
    if (
      lower.includes("503") ||
      lower.includes("unavailable") ||
      lower.includes("high demand") ||
      lower.includes("overloaded")
    ) {
      message =
        "O servidor de IA do Gemini está com alta demanda no momento. Aguarde alguns segundos e tente enviar novamente.";
    } else if (lower.includes("429") || lower.includes("quota")) {
      message =
        "Limite temporário de requisições da API do Gemini atingido. Aguarde um instante e tente novamente.";
    } else if (lower.includes("tempo limite")) {
      message = "O Gemini não respondeu a tempo. Tente enviar novamente em alguns instantes.";
    } else if (lower.includes("gemini_api_key")) {
      message = "A análise com IA está indisponível no momento. Tente novamente mais tarde.";
    }
    return Response.json({ error: message }, { status: 500 });
  }
}
