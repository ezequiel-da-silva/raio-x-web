import { chromium } from "playwright";
import {
  hideOverlaysBeforeScreenshot,
  sanitizeDomInPage,
  type CleanupStats,
} from "./cleaner";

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

export interface ScrapeWarning {
  code: "BOT_OR_LOGIN_WALL";
  message: string;
}

export interface ScrapeResult {
  url: string;
  finalUrl: string;
  title: string;
  screenshotBase64: string;
  fullPageScreenshotBase64?: string;
  pageSections?: string[];
  mobileScreenshotBase64?: string;
  domTree: DomNodeSummary[];
  loadedFonts: string[];
  cleanupStats: CleanupStats;
  warning?: ScrapeWarning;
}

const NAVIGATION_TIMEOUT_MS = 30_000;
const NETWORK_IDLE_CAP_MS = 1_500;
const VIEWPORT = { width: 1440, height: 900 };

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

  return clean
    ? `Não foi possível acessar a URL (${clean}). Verifique o endereço e sua conexão.`
    : "Não foi possível acessar a URL. Verifique o endereço e sua conexão.";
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

async function launchBrowser() {
  const args = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--disable-blink-features=AutomationControlled",
  ];

  try {
    return await chromium.launch({ headless: true, args });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("Executable doesn't exist")) {
      return await chromium.launch({ headless: true, channel: "chrome", args });
    }
    throw err;
  }
}

export async function scrapePage(
  rawUrl: string,
  mode: AnalysisMode = "fold",
  onProgress?: (message: string) => void
): Promise<ScrapeResult> {
  const url = normalizeTargetUrl(rawUrl);

  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      locale: "pt-BR",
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
        throw new Error(formatNavigationError(err));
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

    // 1. Limpa overlays/banners de cookies antes do screenshot
    const hiddenOverlays = await page.evaluate(hideOverlaysBeforeScreenshot);
    await page.waitForTimeout(250);
    onProgress?.(
      mode === "full"
        ? "Página carregada e overlays removidos — capturando faixas Desktop (1440px)..."
        : "Página carregada e overlays removidos — capturando tela Desktop (1440×900)..."
    );

    // 2. Captura 1 screenshot Desktop Above the Fold (1440x900) em JPEG base64
    const screenshotBuffer = await page.screenshot({
      type: "jpeg",
      quality: 80,
      fullPage: false,
    });
    const screenshotBase64 = screenshotBuffer.toString("base64");

    // 2b. No modo "full", faz auto-scroll suave até 6000px para lazy-loading, captura visão completa e até 5 faixas (chunks) de 1440×1200
    let fullPageScreenshotBase64: string | undefined;
    let pageSections: string[] | undefined;
    let mobileScreenshotBase64: string | undefined;

    if (mode === "full") {
      const maxFullHeight = 6000;
      const scrollStep = 900;

      const totalHeight = await page.evaluate(() => {
        return Math.max(
          document.body?.scrollHeight || 0,
          document.documentElement?.scrollHeight || 0
        );
      });

      const targetScrollMax = Math.min(totalHeight, maxFullHeight);
      let lastScrolledY = 0;
      let prevDocHeight = totalHeight;
      let stableSteps = 0;
      for (let y = scrollStep; y < targetScrollMax; y += scrollStep) {
        const currentDocHeight = await page.evaluate((pos) => {
          window.scrollTo({ top: pos, behavior: "instant" });
          return Math.max(
            document.body?.scrollHeight || 0,
            document.documentElement?.scrollHeight || 0
          );
        }, y);
        lastScrolledY = y;
        await page.waitForTimeout(130);
        if (currentDocHeight === prevDocHeight && y >= targetScrollMax - scrollStep) {
          stableSteps += 1;
          if (stableSteps >= 2) break;
        } else {
          stableSteps = 0;
          prevDocHeight = currentDocHeight;
        }
      }

      // Garante um passo final até targetScrollMax quando a página ultrapassa a primeira dobra
      if (targetScrollMax > VIEWPORT.height && lastScrolledY < targetScrollMax) {
        await page.evaluate((pos) => {
          window.scrollTo({ top: pos, behavior: "instant" });
        }, targetScrollMax);
        await page.waitForTimeout(180);
      }

      // Retorna ao topo e limpa novamente possíveis popups/banners que abriram no scroll
      await page.evaluate(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await page.evaluate(hideOverlaysBeforeScreenshot);
      await page.waitForTimeout(150);

      const finalHeight = await page.evaluate(() => {
        return Math.max(
          document.body?.scrollHeight || 0,
          document.documentElement?.scrollHeight || 0
        );
      });

      const clipHeight = Math.max(
        VIEWPORT.height,
        Math.min(finalHeight, maxFullHeight)
      );

      const fullBuffer = await page.screenshot({
        type: "jpeg",
        quality: 50,
        fullPage: true,
        clip: {
          x: 0,
          y: 0,
          width: VIEWPORT.width,
          height: clipHeight,
        },
      });
      fullPageScreenshotBase64 = fullBuffer.toString("base64");

      // Captura até 5 faixas verticais (chunks) de 1440×1200 para leitura nítida no Gemini
      const chunkHeight = 1200;
      const maxChunks = 5;
      const sections: string[] = [];
      for (let i = 0; i < maxChunks; i += 1) {
        const y = i * chunkHeight;
        if (y >= clipHeight) break;
        const h = Math.min(chunkHeight, clipHeight - y);
        if (h < 200 && i > 0) break;

        const chunkBuffer = await page.screenshot({
          type: "jpeg",
          quality: 45,
          scale: "css",
          fullPage: true,
          clip: {
            x: 0,
            y,
            width: VIEWPORT.width,
            height: h,
          },
        });
        sections.push(chunkBuffer.toString("base64"));
      }
      if (sections.length > 0) {
        pageSections = sections;
      }
      onProgress?.(
        `Faixas Desktop (1440px · ${sections.length} blocos) capturadas — extraindo DOM e visão Mobile (390px)...`
      );
    } else {
      onProgress?.("Captura Desktop (1440×900) concluída — extraindo DOM e fontes...");
    }

    // 3. Coleta fontes carregadas e árvore leve de elementos visíveis com computedStyle
    const maxNodesLimit = mode === "full" ? 280 : 200;
    const maxHeightScanLimit = mode === "full" ? 6000 : 2600;

    const { domTree, loadedFonts, title } = await page.evaluate(
      ({ maxNodes, maxHeightScan }) => {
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
        } else if (belowFoldNodes.length < maxNodes * 4) {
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
      };
    },
    { maxNodes: maxNodesLimit, maxHeightScan: maxHeightScanLimit }
    );

    // 3b. No modo "full", captura screenshot Mobile real (390×844, altura até 3000px) para o comparador Mobile
    if (mode === "full") {
      try {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
          window.scrollTo({ top: 0, behavior: "instant" });
        });
        await page.waitForTimeout(300);
        await page.evaluate(hideOverlaysBeforeScreenshot);

        const mobileHeight = await page.evaluate(() => {
          return Math.max(
            document.body?.scrollHeight || 0,
            document.documentElement?.scrollHeight || 0
          );
        });
        const mobileClipHeight = Math.max(844, Math.min(mobileHeight, 3000));

        const mobileBuffer = await page.screenshot({
          type: "jpeg",
          quality: 65,
          fullPage: true,
          clip: {
            x: 0,
            y: 0,
            width: 390,
            height: mobileClipHeight,
          },
        });
        mobileScreenshotBase64 = mobileBuffer.toString("base64");
        onProgress?.("Visão Mobile (390px) e DOM capturados — calculando DNA Visual...");
      } catch {
        // Fallback gracioso: se falhar captura mobile, o comparador usa o fallback rotulado
      }
    }

    // 4. Sanitiza o DOM (remove script, style, SVGs gigantes e data-*)
    const sanitizeStats = await page.evaluate(sanitizeDomInPage);
    const finalUrl = page.url();
    const warning = detectBotOrLoginWall(url, finalUrl, title, domTree.length);

    return {
      url,
      finalUrl,
      title,
      screenshotBase64,
      fullPageScreenshotBase64,
      pageSections,
      mobileScreenshotBase64,
      domTree,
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
