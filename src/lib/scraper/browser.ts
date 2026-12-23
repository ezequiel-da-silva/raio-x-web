import type { Browser, Page } from "playwright-core";
import { CAPTURE_RESPONSE_MAX_BASE64 } from "@/lib/capture/limits";
import {
  getTilesHeight,
  planTiles,
  planTilesRange,
  type CaptureTile,
} from "@/lib/capture/tiles";
import {
  hideOverlaysBeforeScreenshot,
  sanitizeDomInPage,
  type CleanupStats,
} from "./cleaner";
import { collectAccessibilityData } from "./accessibility";
import { getServerlessChromiumPath } from "./chromium";
import { buildAccessibilityReport } from "@/lib/analyzer/accessibility";

export interface ElementBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EssentialComputedStyle {
  color: string;
  backgroundColor: string;
  fontSize: string;
  fontWeight: string;
  borderRadius: string;
  fontFamily: string;
}

export interface DomNodeSummary {
  tag: string;
  text: string;
  isInteractive?: boolean;
  boundingBox: ElementBoundingBox;
  computedStyle: EssentialComputedStyle;
}

export type AnalysisMode = "fold" | "full";

export interface ExtractedImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface ExtractedSection {
  index: number;
  tag: string;
  labelHint: string;
  topPct: number;
  heightPct: number;
  images: ExtractedImage[];
}

export interface PageAssets {
  logoUrl: string | null;
  logoAlt: string | null;
  sections: ExtractedSection[];
  captureHeight: number;
}

export interface CaptureInfo {
  isPartialCapture: boolean;
  capturedPct: number;
  capturedHeight: number;
  totalHeight: number;
  /** Presente só quando a captura Mobile não chegou ao fim da página. */
  mobileCapturedPct?: number;
}

export type AccessibilityRule =
  | "contrast"
  | "image_alt"
  | "accessible_name"
  | "headings"
  | "target_size";

export interface AccessibilityIssue {
  id: string;
  rule: AccessibilityRule;
  severity: "critical" | "warning";
  element: string;
  message: string;
  /** Quantos elementos têm este mesmo problema. */
  occurrences?: number;
  /** Índice em `PageAssets.sections`, não no wireframe da IA. */
  section_index?: number;
  suggested_css?: string;
}

export interface AccessibilityReport {
  score: number;
  total_issues: number;
  critical_count: number;
  warning_count: number;
  issues: AccessibilityIssue[];
  /** Textos cujo fundo não é uma cor sólida verificável. */
  contrast_skipped?: number;
}

export interface ScrapeWarning {
  code: "BOT_OR_LOGIN_WALL";
  message: string;
}

export interface ScrapeResult {
  url: string;
  finalUrl: string;
  title: string;
  screenshotBase64: string;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  assets?: PageAssets;
  captureInfo?: CaptureInfo;
  accessibility?: AccessibilityReport;
  domTree: DomNodeSummary[];
  /** Fundo computado de <body>/<html> (transparente equivale ao branco padrão do navegador). */
  pageBackground?: string;
  loadedFonts: string[];
  cleanupStats: CleanupStats;
  warning?: ScrapeWarning;
}

const NAVIGATION_TIMEOUT_MS = 30_000;
const NETWORK_IDLE_CAP_MS = 1_500;
const VIEWPORT = { width: 1440, height: 900 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };

// Teto da captura no modo Completa, dentro dos 60s da Vercel. Quando ela demora, a IA roda em
// outra requisição (/api/analyze-capture), com tempo próprio
const CAPTURE_BUDGET_MS = 45_000;
// Parte do teto reservada para ler o DOM e capturar o Mobile
const AFTER_DESKTOP_RESERVE_MS = 12_000;
// Acima de ~16.384px o Chromium não desenha a janela inteira
const MAX_VIEWPORT_HEIGHT = 16_000;
// Um site lento para abrir ainda tem este tempo para rolar e capturar
const MIN_DESKTOP_CAPTURE_MS = 5_000;
const MAX_DOM_SECTIONS = 24;

const BLOCKED_TRACKER_PATTERNS = [
  "google-analytics.com",
  "googletagmanager.com",
  "hotjar.com",
  "connect.facebook.net",
  "facebook.net/tr",
  "facebook.com/tr",
  "clarity.ms",
  "segment.io",
  "segment.com",
  "doubleclick.net",
];

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::"
  ) {
    return true;
  }

  // IPv6 ULA (fc00::/7) ou link-local (fe80::/10)
  if (
    host.includes(":") &&
    (host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb"))
  ) {
    return true;
  }

  // IPv4 privado / loopback / link-local
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  }

  return false;
}

const NAVIGATION_RETRY_DELAY_MS = 1_000;
const TRANSIENT_NAV_ERROR_PATTERNS = [
  "ERR_NAME_NOT_RESOLVED",
  "ERR_CONNECTION_",
  "ERR_TIMED_OUT",
  "ERR_NETWORK_CHANGED",
  "ERR_INTERNET_DISCONNECTED",
];

function isTransientNavigationError(message: string): boolean {
  const upper = message.toUpperCase();
  return TRANSIENT_NAV_ERROR_PATTERNS.some((pattern) => upper.includes(pattern));
}

function sanitizePlaywrightError(raw: string): string {
  return raw
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split(/Call log:/i)[0]
    .replace(/^page\.goto:\s*/i, "")
    .trim();
}

function formatNavigationError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const clean = sanitizePlaywrightError(raw);
  const upper = clean.toUpperCase();

  if (upper.includes("ERR_NAME_NOT_RESOLVED")) {
    return "Não foi possível resolver o domínio do site (falha de DNS). Verifique sua conexão com a internet, VPN ou configurações de DNS e tente novamente.";
  }

  if (
    upper.includes("ERR_CONNECTION_") ||
    upper.includes("ERR_INTERNET_DISCONNECTED") ||
    upper.includes("ERR_NETWORK_CHANGED")
  ) {
    return "Não foi possível conectar ao site. Verifique sua conexão com a internet, VPN ou DNS e tente novamente.";
  }

  if (upper.includes("ERR_TIMED_OUT") || clean.toLowerCase().includes("timeout")) {
    return "Tempo limite de 30s excedido ao carregar a página. Verifique se o site está acessível e tente novamente.";
  }

  if (upper.includes("ERR_CERT_") || upper.includes("ERR_SSL_")) {
    return "Não foi possível validar o certificado de segurança (HTTPS/SSL) do site.";
  }

  return "Não foi possível acessar a URL. Verifique o endereço e sua conexão.";
}

/**
 * Valida e normaliza a URL alvo (garante http/https e bloqueia IPs privados/locais contra SSRF).
 */
export function normalizeTargetUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Informe uma URL válida para iniciar a análise.");
  }

  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error("Formato de URL inválido. Exemplo: https://exemplo.com.br");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Apenas URLs com protocolo http:// ou https:// são suportadas.");
  }

  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(
      "URL bloqueada por segurança: endereços locais ou IPs privados (SSRF) não são permitidos."
    );
  }

  if (!parsed.hostname || !parsed.hostname.includes(".")) {
    throw new Error("Informe um domínio válido (ex: https://stripe.com).");
  }

  return parsed.toString();
}

const GATE_PATH_PATTERNS = [
  "login",
  "signin",
  "account-verification",
  "captcha",
  "challenge",
  "cloudflare",
  "verify",
  "blocked",
  "security",
];

const GATE_TITLE_PATTERNS = [
  "just a moment",
  "attention required",
  "access denied",
  "verify you are human",
  "captcha",
  "robot or human",
];

function detectBotOrLoginWall(
  requestedUrl: string,
  finalUrl: string,
  title: string,
  elementsCount: number
): ScrapeWarning | undefined {
  let redirectedToGate = false;
  try {
    const reqParsed = new URL(requestedUrl);
    const finalParsed = new URL(finalUrl);
    const finalPath = finalParsed.pathname.toLowerCase();
    const reqPath = reqParsed.pathname.toLowerCase();

    if (
      finalPath !== reqPath &&
      GATE_PATH_PATTERNS.some((pattern) => finalPath.includes(pattern))
    ) {
      redirectedToGate = true;
    }
  } catch {
    // Ignora erros de parse de URL
  }

  const lowerTitle = (title || "").toLowerCase();
  const hasGateTitle = GATE_TITLE_PATTERNS.some((pattern) =>
    lowerTitle.includes(pattern)
  );
  const hasTooFewElements = elementsCount < 20;

  if (redirectedToGate || hasGateTitle || hasTooFewElements) {
    return {
      code: "BOT_OR_LOGIN_WALL",
      message:
        "Este site redirecionou para uma tela de verificação ou login (ou retornou poucos elementos visíveis). A análise abaixo reflete a página exibida ao navegador.",
    };
  }

  return undefined;
}

function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.AWS_EXECUTION_ENV
  );
}

async function launchBrowser(): Promise<Browser> {
  const args = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--disable-blink-features=AutomationControlled",
  ];

  // Ambiente serverless (Vercel/AWS Lambda): o binário do Playwright completo não
  // existe no deploy. Usamos Chromium headless-shell do @sparticuz/chromium via playwright-core.
  if (isServerlessRuntime()) {
    console.log(
      `[Scraper] Runtime serverless detectado (VERCEL=${process.env.VERCEL ?? ""}) — usando @sparticuz/chromium`
    );
    const [{ default: serverlessChromium }, playwrightCore] = await Promise.all([
      import("@sparticuz/chromium"),
      import("playwright-core"),
    ]);

    // Sem WebGL/SwiftShader: só precisamos de screenshots/DOM (cold start mais rápido e leve)
    try {
      serverlessChromium.setGraphicsMode = false;
    } catch {
      // Fallback silencioso para versões sem o setter
    }

    const executablePath = await getServerlessChromiumPath().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Falha ao iniciar Chromium serverless: ${msg}`, { cause: err });
    });
    console.log(`[Scraper] Chromium serverless pronto em: ${executablePath}`);
    const mergedArgs = Array.from(
      new Set([...serverlessChromium.args, ...args])
    );
    try {
      return await playwrightCore.chromium.launch({
        args: mergedArgs,
        executablePath,
        headless: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Falha ao iniciar Chromium serverless: ${msg}`, { cause: err });
    }
  }

  // Ambiente local (dev/self-hosted com `npx playwright install chromium`)
  const { chromium } = await import("playwright");
  try {
    return (await chromium.launch({ headless: true, args })) as Browser;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("Executable doesn't exist")) {
      return (await chromium.launch({
        headless: true,
        channel: "chrome",
        args,
      })) as Browser;
    }
    throw err;
  }
}

function getPageHeight(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(
      document.body?.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0
    )
  );
}

function getCapturedPct(captured: number, total: number): number {
  return Math.min(100, Math.max(1, Math.round((captured / Math.max(1, total)) * 100)));
}

/** Rola até o fim, acompanhando páginas que crescem, e volta ao topo. Devolve a altura alcançada. */
async function scrollThroughPage(
  page: Page,
  { deadline, stepDelayMs }: { deadline: number; stepDelayMs: number }
): Promise<number> {
  const viewportHeight = page.viewportSize()?.height ?? VIEWPORT.height;
  let pageHeight = await getPageHeight(page);
  const step = Math.min(1_500, Math.max(viewportHeight, Math.round(pageHeight / 25)));
  let reached = viewportHeight;

  while (reached < pageHeight && Date.now() < deadline) {
    const top = reached;
    pageHeight = await page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: "instant" });
      return Math.max(
        document.body?.scrollHeight || 0,
        document.documentElement?.scrollHeight || 0
      );
    }, top);
    await page.waitForTimeout(stepDelayMs);
    reached = top + step;
    if (reached >= pageHeight) {
      // Tempo para o final da página terminar de carregar e, talvez, crescer
      await page.waitForTimeout(stepDelayMs);
      pageHeight = await getPageHeight(page);
    }
  }

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  return reached >= pageHeight ? Number.POSITIVE_INFINITY : reached;
}

/**
 * Abre a janela na altura da página. Sem isso, o Chromium refaz o layout inteiro a cada faixa, o
 * que na CPU da Vercel leva mais de 1s por foto. Fixa antes a altura das seções que dependem da
 * janela (100vh). Devolve false, com tudo desfeito, se o layout ainda assim mudar.
 */
async function expandViewport(page: Page, width: number, pageHeight: number): Promise<boolean> {
  await page.evaluate(() => {
    const heights = new Map<HTMLElement, number>();
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const { height } = el.getBoundingClientRect();
      if (height >= 300 && el.style) heights.set(el, height);
    }
    (window as unknown as { __rxHeights?: Map<HTMLElement, number> }).__rxHeights = heights;
  });
  await page.setViewportSize({ width, height: Math.min(pageHeight, MAX_VIEWPORT_HEIGHT) });
  await page.waitForTimeout(100);

  await page.evaluate(() => {
    const heights = (window as unknown as { __rxHeights?: Map<HTMLElement, number> }).__rxHeights;
    if (!heights) return;
    const hasChanged = (el: Element) => {
      const before = heights.get(el as HTMLElement);
      return before !== undefined && Math.abs(el.getBoundingClientRect().height - before) > 1;
    };
    for (let round = 0; round < 3; round++) {
      // Só os elementos mais internos: os de fora voltam ao tamanho junto com eles
      const changed = Array.from(heights.keys()).filter(
        (el) => hasChanged(el) && !Array.from(el.children).some(hasChanged)
      );
      if (changed.length === 0) break;
      for (const el of changed) {
        if (!el.hasAttribute("data-rx-style")) {
          el.setAttribute("data-rx-style", el.getAttribute("style") ?? "");
        }
        el.style.setProperty("box-sizing", "border-box", "important");
        for (const property of ["height", "min-height", "max-height"]) {
          el.style.setProperty(property, `${heights.get(el)}px`, "important");
        }
      }
    }
  });

  return Math.abs((await getPageHeight(page)) - pageHeight) <= 2;
}

async function restoreViewport(page: Page, viewport: { width: number; height: number }) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("[data-rx-style]")) {
      const style = el.getAttribute("data-rx-style");
      if (style) el.setAttribute("style", style);
      else el.removeAttribute("style");
      el.removeAttribute("data-rx-style");
    }
  });
  await page.setViewportSize(viewport);
  await page.waitForTimeout(100);
}

/**
 * Fotografa a página em faixas, sem depender de uma imagem única (o Chromium falha acima de
 * ~16.384px). Para no prazo e devolve o que já foi capturado.
 */
async function captureInTiles(
  page: Page,
  options: {
    viewport: { width: number; height: number };
    /** Até onde fotografar; menor que a página quando a rolagem não chegou ao fim. */
    targetHeight: number;
    /** Começo do trecho; maior que 0 na captura em lotes (retomada). */
    fromY?: number;
    pageHeight: number;
    quality: number;
    deadline: number;
    /** Tamanho total das faixas em base64; a captura para antes de passar dele. */
    maxBase64?: number;
  }
): Promise<CaptureTile[]> {
  const { viewport } = options;
  const isExpanded = await expandViewport(page, viewport.width, options.pageHeight);
  if (!isExpanded) await restoreViewport(page, viewport);

  const tiles: CaptureTile[] = [];
  let totalBase64 = 0;
  const plan =
    options.fromY && options.fromY > 0
      ? planTilesRange(options.fromY, options.targetHeight)
      : planTiles(options.targetHeight);
  for (const { y, height } of plan) {
    const remainingMs = options.deadline - Date.now();
    if (tiles.length > 0 && remainingMs < 300) break;
    try {
      const buffer = await page.screenshot({
        type: "jpeg",
        quality: options.quality,
        scale: "css",
        // Leva as animações ao estado final; sem isso, blocos com efeito de entrada somem
        animations: "disabled",
        fullPage: true,
        clip: { x: 0, y, width: viewport.width, height },
        timeout: Math.max(tiles.length > 0 ? 300 : 3_000, remainingMs),
      });
      const data = buffer.toString("base64");
      totalBase64 += data.length;
      if (tiles.length > 0 && options.maxBase64 && totalBase64 > options.maxBase64) break;
      tiles.push({ data, height });
    } catch (err) {
      const reason = sanitizePlaywrightError(err instanceof Error ? err.message : String(err));
      console.warn(`[Scraper] Captura interrompida em ${y}px: ${reason}`);
      break;
    }
  }
  if (isExpanded) await restoreViewport(page, viewport);
  return tiles;
}

/** A página aberta na retomada não é a mesma da primeira parte (outra versão/teste A/B). */
export class PageChangedError extends Error {}

export type CapturePhase = "navegador" | "pagina" | "rolagem" | "faixas" | "dom";

/** Falha da captura com a etapa em que ocorreu, para o diagnóstico em produção. */
export class CapturePhaseError extends Error {
  constructor(
    readonly phase: CapturePhase,
    cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export interface CaptureChunkCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface CaptureChunkInput {
  url: string;
  device: "desktop" | "mobile";
  fromY: number;
  /** Sem ele, vai até o fim da página, no limite de tempo e de tamanho. */
  chunkHeight?: number;
  expectedSignature?: string;
  /** Último lote de uma página que nunca termina (rolagem infinita): coleta os detalhes mesmo parcial. */
  collectDetails?: boolean;
  /** Cookies da visita anterior, para a retomada cair na mesma versão da página (testes A/B). */
  cookies?: CaptureChunkCookie[];
}

export interface CaptureChunkResult {
  tiles: CaptureTile[];
  fromY: number;
  capturedEnd: number;
  totalHeight: number;
  isComplete: boolean;
  signature: string;
  cookies: CaptureChunkCookie[];
  finalUrl: string;
  title: string;
  screenshotBase64?: string;
  assets?: PageAssets;
  domTree?: DomNodeSummary[];
  accessibility?: AccessibilityReport;
  pageBackground?: string;
  loadedFonts?: string[];
  warning?: ScrapeWarning;
  hiddenOverlays: number;
}

/** Assinatura da versão da página: altura + título + títulos das seções. */
async function getPageSignature(page: Page, totalHeight: number): Promise<string> {
  const picked = await page.evaluate(() => {
    const texts = Array.from(document.querySelectorAll("h1, h2, h3"))
      .map((el) => (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60))
      .filter(Boolean);
    return [...texts.slice(0, 5), ...texts.slice(-5)].join(">");
  });
  return `${totalHeight}::${picked}`;
}

function assertSamePageVersion(current: string, expected: string) {
  const [currentHeight, currentHead] = current.split("::");
  const [expectedHeight, expectedHead] = expected.split("::");
  const tolerance = Math.max(300, (Number(expectedHeight) || 0) * 0.05);
  if (
    currentHead !== expectedHead ||
    Math.abs((Number(currentHeight) || 0) - (Number(expectedHeight) || 0)) > tolerance
  ) {
    throw new PageChangedError(
      `A página mudou desde a primeira parte da captura. Esperado [${expected}], atual [${current}]`
    );
  }
}

/**
 * Captura a página a partir de `fromY` em uma única visita, até o fim. Só para antes se acabar o
 * tempo ou o tamanho da resposta; aí o navegador salva o que veio e pede o restante, em outra
 * visita. Uma visita só evita cair em outra versão da página (teste A/B).
 * No lote que fecha o Desktop, coleta também DOM, seções e auditoria WCAG.
 */
export async function capturePageChunk(
  input: CaptureChunkInput
): Promise<CaptureChunkResult> {
  const url = normalizeTargetUrl(input.url);
  const viewport = input.device === "desktop" ? VIEWPORT : MOBILE_VIEWPORT;
  const startedAt = Date.now();
  const captureDeadline = startedAt + 45_000;
  const scrollDeadline = startedAt + 20_000;

  let phase: CapturePhase = "navegador";
  let browser: Browser | undefined;
  try {
    browser = await launchBrowser();
    phase = "pagina";
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      locale: "pt-BR",
      reducedMotion: "reduce",
      extraHTTPHeaders: { "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8" },
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
    });
    if (input.cookies?.length) {
      await context.addCookies(input.cookies).catch((err) => {
        console.warn("[CaptureChunk] Cookies da visita anterior ignorados:", err);
      });
    }
    const page = await context.newPage();
    page.setDefaultTimeout(NAVIGATION_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    await page.route("**/*", (route) => {
      const req = route.request();
      if (req.resourceType() === "media") return route.abort();
      const reqUrl = req.url().toLowerCase();
      if (BLOCKED_TRACKER_PATTERNS.some((pattern) => reqUrl.includes(pattern))) {
        return route.abort();
      }
      return route.continue();
    });

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
        break;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : String(err);
        if (attempt < 2 && isTransientNavigationError(rawMessage)) {
          await page.waitForTimeout(NAVIGATION_RETRY_DELAY_MS);
          continue;
        }
        throw new Error(formatNavigationError(err), { cause: err });
      }
    }
    await Promise.race([
      page.waitForLoadState("networkidle").catch(() => undefined),
      page.waitForTimeout(NETWORK_IDLE_CAP_MS),
    ]);
    await page
      .evaluate(async () => {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
      })
      .catch(() => undefined);

    const hiddenOverlays = await page.evaluate(hideOverlaysBeforeScreenshot);
    await page.waitForTimeout(250);

    let screenshotBase64: string | undefined;
    if (input.fromY === 0 && input.device === "desktop") {
      const buffer = await page.screenshot({
        type: "jpeg",
        quality: 80,
        animations: "disabled",
        fullPage: false,
      });
      screenshotBase64 = buffer.toString("base64");
    }

    phase = "rolagem";
    const reached = await scrollThroughPage(page, {
      deadline: scrollDeadline,
      stepDelayMs: input.device === "desktop" ? 130 : 50,
    });
    await page.evaluate(hideOverlaysBeforeScreenshot);
    await page.waitForTimeout(150);

    const totalHeight = Math.max(viewport.height, await getPageHeight(page));
    const signature = await getPageSignature(page, totalHeight);
    if (input.expectedSignature) assertSamePageVersion(signature, input.expectedSignature);

    phase = "faixas";
    const desiredEnd = input.chunkHeight
      ? Math.min(totalHeight, input.fromY + input.chunkHeight)
      : totalHeight;
    const targetEnd = Math.min(desiredEnd, reached);
    const tiles =
      targetEnd > input.fromY
        ? await captureInTiles(page, {
            viewport,
            targetHeight: targetEnd,
            fromY: input.fromY,
            pageHeight: totalHeight,
            quality: input.device === "desktop" ? 50 : 60,
            deadline: captureDeadline,
            maxBase64: CAPTURE_RESPONSE_MAX_BASE64 - (screenshotBase64?.length ?? 0),
          })
        : [];
    const capturedEnd = input.fromY + getTilesHeight(tiles);
    const isComplete = capturedEnd >= totalHeight - 40;

    phase = "dom";
    let details: Pick<
      CaptureChunkResult,
      "assets" | "domTree" | "accessibility" | "pageBackground" | "loadedFonts" | "title"
    > = { title: await page.title() };
    if (input.device === "desktop" && (isComplete || input.collectDetails)) {
      const detailsHeight = isComplete ? totalHeight : capturedEnd;
      const collected = await collectDomSummary(page, {
        maxNodes: 280,
        maxHeightScan: detailsHeight,
      });
      const assets = await extractPageAssets(page, detailsHeight);
      details = {
        ...collected,
        assets,
        accessibility: await collectAccessibility(page, detailsHeight, assets),
      };
    }

    const finalUrl = page.url();
    const cookies = (await context.cookies()).map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.expires,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: cookie.sameSite,
    }));
    console.log(
      `[CaptureChunk] ${input.device} ${input.fromY}->${capturedEnd}/${totalHeight} em ${((Date.now() - startedAt) / 1000).toFixed(1)}s completo=${isComplete}`
    );
    return {
      tiles,
      fromY: input.fromY,
      capturedEnd,
      totalHeight,
      isComplete,
      signature,
      cookies,
      finalUrl,
      screenshotBase64,
      hiddenOverlays,
      warning:
        input.device === "desktop" && details.domTree
          ? detectBotOrLoginWall(url, finalUrl, details.title ?? "", details.domTree.length)
          : undefined,
      ...details,
    };
  } catch (err) {
    if (err instanceof PageChangedError) throw err;
    throw new CapturePhaseError(phase, err);
  } finally {
    // Um navegador que já caiu não pode esconder o erro original
    await browser?.close().catch(() => undefined);
  }
}

/** Árvore leve de elementos visíveis (até `maxHeightScan`), executada no navegador. */
async function collectDomSummary(
  page: Page,
  args: { maxNodes: number; maxHeightScan: number }
) {
  return page.evaluate(({ maxNodes, maxHeightScan }) => {
      const fontsSet = new Set<string>();
      if (document.fonts) {
        document.fonts.forEach((font) => {
          if (font.status === "loaded" && font.family) {
            fontsSet.add(font.family.replace(/^["']|["']$/g, "").trim());
          }
        });
      }

      const relevantTags = new Set([
        "header",
        "nav",
        "main",
        "section",
        "article",
        "aside",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "p",
        "a",
        "button",
        "input",
        "form",
        "ul",
        "li",
        "span",
        "div",
        "img",
      ]);

      const aboveFoldNodes: DomNodeSummary[] = [];
      const belowFoldNodes: DomNodeSummary[] = [];
      const foldHeight = 900;
      const candidates = document.querySelectorAll<HTMLElement>(
        'header, nav, main, section, h1, h2, h3, h4, p, a, button, [role="button"], input, form, img, div, span, footer'
      );

      for (const el of candidates) {
        if (aboveFoldNodes.length >= maxNodes) break;
        const tag = el.tagName.toLowerCase();
        const role = (el.getAttribute("role") || "").toLowerCase();
        const isInteractive = tag === "button" || tag === "a" || role === "button";
        if (!relevantTags.has(tag) && !isInteractive) continue;

        const style = window.getComputedStyle(el);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number.parseFloat(style.opacity) < 0.05
        ) {
          continue;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 10) continue;
        if (rect.top > maxHeightScan || rect.bottom < 0) continue;

        const rawText = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || "")
          .replace(/\s+/g, " ")
          .trim();

        const isContainer =
          tag === "header" ||
          tag === "nav" ||
          tag === "main" ||
          tag === "section" ||
          tag === "footer";

        const hasBg =
          style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent";

        // Filtra divs/spans puramente estruturais sem texto direto nem fundo visível (exceto interativos)
        if ((tag === "div" || tag === "span") && !hasBg && !isInteractive) {
          const directText = Array.from(el.childNodes)
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent?.trim() || "")
            .join(" ")
            .trim();
          if (!directText) continue;
        }

        if (!isContainer && !isInteractive && !rawText && !hasBg && tag !== "img" && tag !== "input") {
          continue;
        }

        const summary: DomNodeSummary = {
          tag,
          text: rawText.slice(0, 140),
          isInteractive,
          boundingBox: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          computedStyle: {
            color: style.color,
            backgroundColor: style.backgroundColor,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            borderRadius: style.borderRadius,
            fontFamily: style.fontFamily,
          },
        };

        if (rect.top <= foldHeight) {
          aboveFoldNodes.push(summary);
        } else if (belowFoldNodes.length < maxNodes * 12) {
          belowFoldNodes.push(summary);
        }
      }

      // Amostragem estratificada de belowFoldNodes ao longo de toda a altura real (garantindo rodapé e seções inferiores)
      const remainingSlots = Math.max(0, maxNodes - aboveFoldNodes.length);
      let sampledBelow: DomNodeSummary[];
      if (belowFoldNodes.length <= remainingSlots) {
        sampledBelow = belowFoldNodes;
      } else {
        const sortedBelow = [...belowFoldNodes].sort(
          (a, b) => a.boundingBox.y - b.boundingBox.y
        );
        const step = sortedBelow.length / remainingSlots;
        sampledBelow = Array.from({ length: remainingSlots }, (_, idx) => {
          const targetIdx = Math.min(
            sortedBelow.length - 1,
            Math.floor(idx * step)
          );
          return sortedBelow[targetIdx];
        });
      }

      const domTree = [...aboveFoldNodes, ...sampledBelow];

      return {
        domTree,
        loadedFonts: Array.from(fontsSet),
        title: document.title || "",
        pageBackground:
          [document.body, document.documentElement]
            .filter(Boolean)
            .map((el) => window.getComputedStyle(el).backgroundColor)
            .find((bg) => bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") ||
          "rgb(255, 255, 255)",
      };}, args);
}

/** Logo, seções reais do DOM e imagens por seção, executado no navegador. */
async function extractPageAssets(page: Page, targetCaptureHeight: number): Promise<PageAssets> {
  return page.evaluate(
    ({ targetCaptureHeight, maxSections }) => {
        const scrollY = window.scrollY || 0;
        const safeCaptureHeight = Math.max(1, targetCaptureHeight);

        const isVisibleEl = (el: Element): boolean => {
          const style = window.getComputedStyle(el);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            Number.parseFloat(style.opacity) < 0.05
          ) {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const resolveImageUrl = (rawSrc: string | null | undefined): string | null => {
          if (!rawSrc) return null;
          const trimmed = rawSrc.trim();
          if (!trimmed || trimmed.startsWith("blob:") || trimmed.startsWith("javascript:")) {
            return null;
          }
          if (trimmed.startsWith("data:")) {
            // Rejeita data URIs gigantes (> 4KB) ou pixels transparentes em base64
            if (trimmed.length > 4096) return null;
            return null;
          }
          try {
            const abs = new URL(trimmed, window.location.href).toString();
            if (!abs.startsWith("http://") && !abs.startsWith("https://")) {
              return null;
            }
            return abs;
          } catch {
            return null;
          }
        };

        // 1) Extração da logoUrl principal no <header>/<nav> (primeiro <img> ou <svg> válido)
        let logoUrl: string | null = null;
        let logoAlt: string | null = null;

        const headerRoots: Element[] = [];
        const headerEl = document.querySelector("header");
        const navEl = document.querySelector("nav");
        if (headerEl) headerRoots.push(headerEl);
        if (navEl && (!headerEl || !headerEl.contains(navEl))) headerRoots.push(navEl);
        if (headerRoots.length === 0 && document.body) {
          headerRoots.push(document.body);
        }

        const isInTopBand = (rect: DOMRect) => rect.top + scrollY <= 180;

        // 1a) Prioriza <img> em <header>/<nav>
        for (const root of headerRoots) {
          const imgs = Array.from(root.querySelectorAll("img"));
          const candidates = imgs.filter((img) => {
            if (!isVisibleEl(img)) return false;
            const rect = img.getBoundingClientRect();
            if (root === document.body && !isInTopBand(rect)) return false;
            if (rect.width < 20 || rect.height < 12) return false;
            if (rect.width > 420 || rect.height > 140) return false;
            if (img.naturalWidth === 1 && img.naturalHeight === 1) return false;
            return true;
          });

          // Prefere imagens cujo alt/class/id/src sugira logo/brand
          candidates.sort((a, b) => {
            const score = (el: HTMLImageElement) => {
              const hint = `${el.alt} ${el.className} ${el.id} ${el.currentSrc || el.src}`.toLowerCase();
              let s = 0;
              if (hint.includes("logo") || hint.includes("brand")) s += 10;
              if (el.closest("a")) s += 3;
              return s;
            };
            return score(b) - score(a);
          });

          for (const img of candidates) {
            const raw = img.currentSrc || img.getAttribute("src") || "";
            if (raw.startsWith("data:") && raw.length <= 8192) {
              logoUrl = raw;
              logoAlt = (img.alt || document.title || "Logo").trim().slice(0, 80);
              break;
            }
            const resolved = resolveImageUrl(raw);
            if (resolved) {
              logoUrl = resolved;
              logoAlt = (img.alt || document.title || "Logo").trim().slice(0, 80);
              break;
            }
          }
          if (logoUrl) break;
        }

        // 1b) Fallback: primeiro <svg> compacto de marca no <header>/<nav> serializado como data URI seguro
        if (!logoUrl) {
          for (const root of headerRoots) {
            const svgs = Array.from(root.querySelectorAll("a svg, svg"));
            for (const svg of svgs) {
              if (!isVisibleEl(svg)) continue;
              const rect = svg.getBoundingClientRect();
              if (root === document.body && !isInTopBand(rect)) continue;
              if (rect.width < 24 || rect.height < 12) continue;
              if (rect.width > 340 || rect.height > 96) continue;
              // Evita ícones quadrados pequenos de menu/lupa (ex.: 24x24) quando há texto de marca
              const isSmallSquareIcon = rect.width <= 28 && rect.height <= 28;
              const hint = `${svg.getAttribute("aria-label") || ""} ${svg.getAttribute("class") || ""} ${svg.closest("a")?.getAttribute("aria-label") || ""}`.toLowerCase();
              if (isSmallSquareIcon && !hint.includes("logo") && !hint.includes("home")) {
                continue;
              }
              const clone = svg.cloneNode(true) as SVGSVGElement;
              if (!clone.getAttribute("xmlns")) {
                clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
              }
              if (!clone.getAttribute("viewBox")) {
                clone.setAttribute(
                  "viewBox",
                  `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`
                );
              }
              const serialized = clone.outerHTML.replace(/\s+/g, " ").trim();
              if (serialized.length > 0 && serialized.length <= 6144) {
                logoUrl = `data:image/svg+xml;utf8,${encodeURIComponent(serialized)}`;
                logoAlt = (
                  svg.getAttribute("aria-label") ||
                  svg.closest("a")?.getAttribute("aria-label") ||
                  document.title ||
                  "Logo"
                )
                  .trim()
                  .slice(0, 80);
                break;
              }
            }
            if (logoUrl) break;
          }
        }

        // 2) Coleta das seções reais do DOM (header, main > section, footer + fallback)
        const rawCandidates: HTMLElement[] = [];
        const addUnique = (els: NodeListOf<HTMLElement> | HTMLElement[]) => {
          for (const el of Array.from(els)) {
            if (!rawCandidates.includes(el)) rawCandidates.push(el);
          }
        };

        const headerNode = document.querySelector<HTMLElement>("header");
        if (headerNode) addUnique([headerNode]);

        const mainSections = document.querySelectorAll<HTMLElement>("main > section");
        if (mainSections.length > 0) {
          addUnique(mainSections);
        } else {
          const fallbackSections = document.querySelectorAll<HTMLElement>(
            'body > section, [role="main"] > section, main > article, main > div'
          );
          addUnique(fallbackSections);
        }

        const footerNode = document.querySelector<HTMLElement>("footer");
        if (footerNode) addUnique([footerNode]);

        // Filtra visíveis dentro da altura capturada, com altura mínima de 40px, sem aninhamento duplicado
        const visibleCandidates = rawCandidates
          .filter((el) => {
            if (!isVisibleEl(el)) return false;
            const rect = el.getBoundingClientRect();
            const docTop = rect.top + scrollY;
            if (rect.height < 40 || rect.width < 200) return false;
            if (docTop >= safeCaptureHeight) return false;
            return true;
          })
          .filter((el, _, arr) => {
            // Remove elementos contidos dentro de outro candidato já selecionado
            return !arr.some((other) => other !== el && other.contains(el));
          });

        visibleCandidates.sort((a, b) => {
          const aTop = a.getBoundingClientRect().top + scrollY;
          const bTop = b.getBoundingClientRect().top + scrollY;
          return aTop - bTop;
        });

        const extractImagesFromSection = (sectionEl: HTMLElement): ExtractedImage[] => {
          const seen = new Set<string>();
          const imgs: ExtractedImage[] = [];
          const imgNodes = sectionEl.querySelectorAll("img");

          for (const img of Array.from(imgNodes)) {
            if (!isVisibleEl(img)) continue;
            const rect = img.getBoundingClientRect();
            // Filtra pixels 1x1 e ícones minúsculos (< 32px)
            if (rect.width < 32 || rect.height < 32) continue;
            if (
              (img.naturalWidth > 0 && img.naturalWidth <= 1) ||
              (img.naturalHeight > 0 && img.naturalHeight <= 1)
            ) {
              continue;
            }
            const resolvedUrl = resolveImageUrl(
              img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src")
            );
            if (!resolvedUrl || seen.has(resolvedUrl)) continue;
            seen.add(resolvedUrl);

            imgs.push({
              url: resolvedUrl,
              alt: (img.alt || img.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 100),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            });
          }

          // Prioriza imagens maiores/mais relevantes e limita a 4 por seção
          imgs.sort((a, b) => b.width * b.height - a.width * a.height);
          return imgs.slice(0, 4);
        };

        // Acima do limite, descarta as seções finais, mas nunca o rodapé
        const lastCandidate = visibleCandidates[visibleCandidates.length - 1];
        const selected =
          visibleCandidates.length > maxSections && lastCandidate.tagName === "FOOTER"
            ? [...visibleCandidates.slice(0, maxSections - 1), lastCandidate]
            : visibleCandidates.slice(0, maxSections);

        const sections: ExtractedSection[] = selected.map((el, idx) => {
          const rect = el.getBoundingClientRect();
          const docTop = Math.max(0, rect.top + scrollY);
          const visibleBottom = Math.min(safeCaptureHeight, docTop + rect.height);
          const clampedHeight = Math.max(0, visibleBottom - docTop);

          const topPct = Number(
            Math.max(0, Math.min(100, (docTop / safeCaptureHeight) * 100)).toFixed(2)
          );
          const heightPct = Number(
            Math.max(0, Math.min(100 - topPct, (clampedHeight / safeCaptureHeight) * 100)).toFixed(2)
          );

          const headingEl = el.querySelector("h1, h2, h3");
          const headingText = (
            headingEl?.textContent ||
            el.getAttribute("aria-label") ||
            // Sem heading, o texto visível identifica melhor a seção do que o id ou a tag
            el.innerText?.trim() ||
            el.id ||
            el.tagName.toLowerCase()
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80);

          return {
            index: idx,
            tag: el.tagName.toLowerCase(),
            labelHint: headingText || el.tagName.toLowerCase(),
            topPct,
            heightPct,
            images: extractImagesFromSection(el),
          };
        });

        return {
          logoUrl,
          logoAlt,
          sections,
          captureHeight: safeCaptureHeight,
        };},
    { targetCaptureHeight, maxSections: MAX_DOM_SECTIONS }
  );
}

async function collectAccessibility(
  page: Page,
  captureHeight: number,
  assets: PageAssets
): Promise<AccessibilityReport | undefined> {
  try {
    const rawAccessibility = await page.evaluate(collectAccessibilityData, { captureHeight });
    return buildAccessibilityReport(rawAccessibility, assets.sections, captureHeight);
  } catch (err) {
    console.warn("[Scraper] Auditoria de acessibilidade ignorada:", err);
    return undefined;
  }
}

export async function scrapePage(
  rawUrl: string,
  mode: AnalysisMode = "fold",
  onProgress?: (message: string) => void
): Promise<ScrapeResult> {
  const url = normalizeTargetUrl(rawUrl);
  const startedAt = Date.now();
  const captureDeadline = startedAt + CAPTURE_BUDGET_MS;
  // Segundos acumulados ao fim de cada etapa, para saber nos logs o que demorou em produção
  const timings: Record<string, number> = {};
  const mark = (step: string) => {
    timings[step] = Number(((Date.now() - startedAt) / 1000).toFixed(1));
  };

  const browser = await launchBrowser();
  mark("navegador");

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      locale: "pt-BR",
      reducedMotion: "reduce",
      extraHTTPHeaders: {
        "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8",
      },
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    });

    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", {
        get: () => false,
      });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(NAVIGATION_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);

    // Bloqueia mídia pesada e trackers/analytics para acelerar o scraping preservando CSS, fontes e imagens
    await page.route("**/*", (route) => {
      const req = route.request();
      const resourceType = req.resourceType();

      if (resourceType === "media") {
        return route.abort();
      }

      const reqUrl = req.url().toLowerCase();
      if (BLOCKED_TRACKER_PATTERNS.some((pattern) => reqUrl.includes(pattern))) {
        return route.abort();
      }

      return route.continue();
    });

    const maxNavAttempts = 2;
    for (let attempt = 1; attempt <= maxNavAttempts; attempt++) {
      try {
        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: NAVIGATION_TIMEOUT_MS,
        });
        break;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : String(err);
        if (attempt < maxNavAttempts && isTransientNavigationError(rawMessage)) {
          console.warn(
            `[Scraper] Erro transitório ao acessar ${url} (tentativa ${attempt}/${maxNavAttempts}): ${sanitizePlaywrightError(rawMessage)}. Tentando novamente em ${NAVIGATION_RETRY_DELAY_MS}ms...`
          );
          onProgress?.("Instabilidade de rede/DNS detectada, tentando reconectar...");
          await page.waitForTimeout(NAVIGATION_RETRY_DELAY_MS);
          continue;
        }
        throw new Error(formatNavigationError(err), { cause: err });
      }
    }

    // Aguarda breve estabilização de rede (máximo 1500ms) e fontes sem estourar o timeout
    await Promise.race([
      page.waitForLoadState("networkidle").catch(() => undefined),
      page.waitForTimeout(NETWORK_IDLE_CAP_MS),
    ]);

    await page
      .evaluate(async () => {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
      })
      .catch(() => undefined);

    mark("pagina");

    // 1. Limpa overlays/banners de cookies antes do screenshot
    const hiddenOverlays = await page.evaluate(hideOverlaysBeforeScreenshot);
    await page.waitForTimeout(250);
    onProgress?.(
      mode === "full"
        ? "Página carregada e overlays removidos — capturando a página inteira (1440px)..."
        : "Página carregada e overlays removidos — capturando tela Desktop (1440×900)..."
    );

    // 2. Captura 1 screenshot Desktop Above the Fold (1440x900) em JPEG base64
    const screenshotBuffer = await page.screenshot({
      type: "jpeg",
      quality: 80,
      animations: "disabled",
      fullPage: false,
    });
    const screenshotBase64 = screenshotBuffer.toString("base64");

    // 2b. No modo "full", rola a página para disparar o lazy-loading e a captura em faixas
    let captureTiles: CaptureTile[] | undefined;
    let mobileTiles: CaptureTile[] | undefined;
    let captureHeight = VIEWPORT.height;
    let captureInfo: CaptureInfo | undefined;

    if (mode === "full") {
      const desktopDeadline = Math.max(
        captureDeadline - AFTER_DESKTOP_RESERVE_MS,
        Date.now() + MIN_DESKTOP_CAPTURE_MS
      );
      const scrollDeadline = Date.now() + (desktopDeadline - Date.now()) * 0.45;
      const reachedHeight = await scrollThroughPage(page, {
        deadline: scrollDeadline,
        stepDelayMs: 130,
      });

      mark("rolagem");

      // Limpa de novo popups e banners que abriram durante a rolagem
      await page.evaluate(hideOverlaysBeforeScreenshot);
      await page.waitForTimeout(150);

      const totalHeight = Math.max(VIEWPORT.height, await getPageHeight(page));
      // O que a rolagem não alcançou pode ter conteúdo ainda não carregado
      const targetHeight = Math.max(VIEWPORT.height, Math.min(totalHeight, reachedHeight));
      captureTiles = await captureInTiles(page, {
        viewport: VIEWPORT,
        targetHeight,
        pageHeight: totalHeight,
        quality: 50,
        deadline: desktopDeadline,
      });
      mark("faixasDesktop");
      if (captureTiles.length === 0) {
        throw new Error("Timeout ao capturar a página.");
      }

      captureHeight = getTilesHeight(captureTiles);
      const isPartialCapture = totalHeight > captureHeight + 40;
      captureInfo = {
        isPartialCapture,
        capturedPct: getCapturedPct(captureHeight, totalHeight),
        capturedHeight: captureHeight,
        totalHeight,
      };
      onProgress?.("Página Desktop (1440px) capturada — extraindo DOM e visão Mobile (390px)...");
    } else {
      onProgress?.("Captura Desktop (1440×900) concluída — extraindo DOM e fontes...");
    }

    // 3. Coleta fontes carregadas e árvore leve de elementos visíveis com computedStyle
    const maxNodesLimit = mode === "full" ? 280 : 200;
    const maxHeightScanLimit = mode === "full" ? captureHeight : 2600;

    const { domTree, loadedFonts, title, pageBackground } = await collectDomSummary(page, {
      maxNodes: maxNodesLimit,
      maxHeightScan: maxHeightScanLimit,
    });

    // 3a. Extração de ativos reais da página (logo principal, seções reais com topPct/heightPct e até 4 imagens por seção)
    const assets: PageAssets = await extractPageAssets(page, captureHeight);

    // 3a-2. Auditoria WCAG determinística no layout Desktop; uma falha aqui não interrompe a análise
    const accessibility = await collectAccessibility(page, captureHeight, assets);

    mark("dom");

    // 3b. No modo "full", captura também o Mobile real, no tempo que sobrar
    if (mode === "full" && Date.now() < captureDeadline) {
      try {
        await page.setViewportSize(MOBILE_VIEWPORT);
        await page.waitForTimeout(300);
        await scrollThroughPage(page, {
          deadline: Date.now() + (captureDeadline - Date.now()) * 0.3,
          stepDelayMs: 50,
        });
        await page.evaluate(hideOverlaysBeforeScreenshot);

        const mobileHeight = Math.max(MOBILE_VIEWPORT.height, await getPageHeight(page));
        const tiles = await captureInTiles(page, {
          viewport: MOBILE_VIEWPORT,
          targetHeight: mobileHeight,
          pageHeight: mobileHeight,
          quality: 60,
          deadline: captureDeadline,
        });
        if (tiles.length > 0) {
          mobileTiles = tiles;
          const capturedHeight = getTilesHeight(tiles);
          if (captureInfo && mobileHeight > capturedHeight + 40) {
            captureInfo.mobileCapturedPct = getCapturedPct(capturedHeight, mobileHeight);
          }
        }
        onProgress?.("Visão Mobile (390px) e DOM capturados — calculando DNA Visual...");
      } catch (err) {
        // Sem captura Mobile, o comparador usa a Desktop com um rótulo
        console.warn("[Scraper] Captura Mobile ignorada:", err);
      }
    }

    // 4. Sanitiza o DOM (remove script, style, SVGs gigantes e data-*)
    const sanitizeStats = await page.evaluate(sanitizeDomInPage);
    const finalUrl = page.url();
    mark("mobile");
    console.log("[Scraper] Tempos acumulados (s):", {
      ...timings,
      faixas: captureTiles?.length ?? 0,
      faixasMobile: mobileTiles?.length ?? 0,
      capturedPct: captureInfo?.capturedPct,
    });
    const warning = detectBotOrLoginWall(url, finalUrl, title, domTree.length);

    return {
      url,
      finalUrl,
      title,
      screenshotBase64,
      captureTiles,
      mobileTiles,
      assets,
      captureInfo,
      accessibility,
      domTree,
      pageBackground,
      loadedFonts,
      cleanupStats: {
        hiddenOverlays,
        ...sanitizeStats,
      },
      warning,
    };
  } finally {
    await browser.close();
  }
}
