import { z } from "zod";

// Mensagens emitidas por normalizeTargetUrl e formatNavigationError (src/lib/scraper/browser.ts)
const INVALID_URL_PATTERNS = [
  /^Informe uma URL/i,
  /^Informe um domínio/i,
  /^Formato de URL inválido/i,
  /^Apenas URLs com protocolo/i,
  /^URL bloqueada por segurança/i,
  /^Não foi possível acessar a URL/i,
  /^Não foi possível resolver o domínio/i,
];

/**
 * Converte o erro em mensagem para o usuário. O texto original nunca é repassado, exceto nas
 * mensagens escritas por nós em INVALID_URL_PATTERNS; o detalhe técnico fica nos logs.
 */
export function classifyError(error: unknown): { code: string; message: string } {
  if (error instanceof z.ZodError) {
    return {
      code: "VALIDATION_ERROR",
      message: "A IA retornou uma resposta em formato inesperado. Tente novamente.",
    };
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  if (INVALID_URL_PATTERNS.some((pattern) => pattern.test(rawMessage))) {
    return { code: "INVALID_URL", message: rawMessage };
  }

  // Antes dos demais: o log do navegador traz URLs e números que casariam com outros padrões
  if (
    lower.includes("falha ao iniciar chromium") ||
    lower.includes("browsertype.launch") ||
    lower.includes("executable doesn't exist") ||
    // O navegador caiu no meio da captura (ex.: falta de memória)
    lower.includes("has been closed") ||
    lower.includes("target crashed") ||
    lower.includes("page crashed")
  ) {
    return {
      code: "SCRAPER_ERROR",
      message:
        "Não foi possível abrir o site para análise agora. Tente novamente em alguns instantes.",
    };
  }

  if (lower.includes("timeout") || lower.includes("tempo limite")) {
    return {
      code: "TIMEOUT",
      message:
        lower.includes("gemini") || lower.includes("modelo")
          ? "A IA não respondeu a tempo. Tente novamente em alguns instantes."
          : "O site demorou demais para carregar. Verifique se ele está acessível e tente novamente.",
    };
  }

  if (lower.includes("gemini_api_key")) {
    return {
      code: "MISSING_API_KEY",
      message: "A análise com IA está indisponível no momento. Tente novamente mais tarde.",
    };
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
        "O servidor de IA do Gemini está com alta demanda no momento. Isso costuma ser temporário — aguarde alguns segundos e tente novamente.",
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
        "Não foi possível concluir a análise com a IA do Gemini. Tente novamente em alguns instantes.",
    };
  }

  return {
    code: "INTERNAL_ERROR",
    message: "Ocorreu um erro inesperado durante a análise. Tente novamente em alguns instantes.",
  };
}
