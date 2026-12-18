/**
 * Scripts injetados no navegador via Playwright (page.evaluate).
 * Todas as funções abaixo são autocontidas para serialização segura pelo Playwright.
 */

export interface CleanupStats {
  hiddenOverlays: number;
  removedNodes: number;
  strippedDataAttributes: number;
}

/**
 * Executa ANTES do screenshot para ocultar banners de cookies, pop-ups fixos,
 * backdrops de modais e widgets intrusivos sem remover estilos da página.
 */
export function hideOverlaysBeforeScreenshot(): number {
  let hiddenCount = 0;

  const overlayKeywords = [
    "cookie",
    "consent",
    "gdpr",
    "lgpd",
    "onetrust",
    "cookiebot",
    "didomi",
    "quantcast",
    "trustarc",
    "privacy-banner",
    "newsletter-modal",
    "popup-modal",
    "intercom-lightweight",
    "crisp-client",
    "drift-frame",
    "hubspot-messages",
  ];

  const explicitSelectors = [
    '[id*="cookie" i]',
    '[class*="cookie" i]',
    '[id*="consent" i]',
    '[class*="consent" i]',
    '[id*="onetrust" i]',
    '[id*="cookiebot" i]',
    '[id*="gdpr" i]',
    '[id*="lgpd" i]',
    '[role="dialog"][aria-modal="true"]',
    '[class*="modal-backdrop" i]',
    '[class*="overlay-backdrop" i]',
  ];

  const hideElement = (el: HTMLElement) => {
    if (el.dataset.__raioxHidden === "1") return;
    el.style.setProperty("display", "none", "important");
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("opacity", "0", "important");
    el.dataset.__raioxHidden = "1";
    hiddenCount += 1;
  };

  for (const selector of explicitSelectors) {
    try {
      const nodes = document.querySelectorAll<HTMLElement>(selector);
      nodes.forEach((el) => {
        const tag = el.tagName.toLowerCase();
        if (tag === "html" || tag === "body" || tag === "main") return;
        const rect = el.getBoundingClientRect();
        // Evita esconder containers principais gigantes que só tenham "cookie" em classe auxiliar
        if (rect.width > window.innerWidth * 0.95 && rect.height > window.innerHeight * 0.95) {
          const style = window.getComputedStyle(el);
          if (style.position !== "fixed" && style.position !== "absolute") return;
        }
        hideElement(el);
      });
    } catch {
      // Ignora seletores não suportados
    }
  }

  // Varredura por elementos fixed/sticky com z-index elevado que parecem banners/popups
  const allElements = document.querySelectorAll<HTMLElement>("*");
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  allElements.forEach((el) => {
    if (el.dataset.__raioxHidden === "1") return;
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "body" || tag === "header" || tag === "nav") {
      return;
    }

    const style = window.getComputedStyle(el);
    if (style.position !== "fixed" && style.position !== "sticky") return;
    if (style.display === "none" || style.visibility === "hidden") return;

    const zIndex = Number.parseInt(style.zIndex, 10);
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    // Preserva navbars fixas no topo
    const isTopNavbar =
      rect.top <= 24 && rect.height <= 120 && rect.width >= viewportW * 0.5;
    if (isTopNavbar) return;

    const idAndClass = `${el.id} ${typeof el.className === "string" ? el.className : ""}`.toLowerCase();
    const matchesKeyword = overlayKeywords.some((kw) => idAndClass.includes(kw));

    const coversMostViewport =
      rect.width >= viewportW * 0.6 && rect.height >= viewportH * 0.5;
    const isBottomBanner =
      rect.bottom >= viewportH - 30 && rect.height <= viewportH * 0.45 && zIndex >= 100;
    const isFloatingWidget =
      rect.width <= 420 && rect.height <= 420 && rect.bottom >= viewportH - 40 && zIndex >= 999;

    if (
      matchesKeyword ||
      (zIndex >= 50 && coversMostViewport) ||
      isBottomBanner ||
      isFloatingWidget
    ) {
      hideElement(el);
    }
  });

  // Garante que o body não fique travado por modal
  document.documentElement.style.setProperty("overflow", "auto", "important");
  document.body.style.setProperty("overflow", "auto", "important");

  return hiddenCount;
}

/**
 * Sanitiza um clone do DOM removendo script, style, noscript, SVGs gigantes e atributos data-*.
 * Deve ser executada após a captura visual ou sobre clone para não invalidar getComputedStyle.
 */
export function sanitizeDomInPage(): Omit<CleanupStats, "hiddenOverlays"> {
  let removedNodes = 0;
  let strippedDataAttributes = 0;

  // Remove tags não-visuais
  const removableTags = document.querySelectorAll("script, style, noscript, template, iframe");
  removableTags.forEach((node) => {
    node.remove();
    removedNodes += 1;
  });

  // Remove SVGs gigantes (ilustrações/mapas muito pesados)
  const svgs = document.querySelectorAll("svg");
  svgs.forEach((svg) => {
    const rect = svg.getBoundingClientRect();
    const pathCount = svg.querySelectorAll("path, circle, rect, polygon, line").length;
    if (rect.width > 200 || rect.height > 200 || pathCount > 25) {
      svg.remove();
      removedNodes += 1;
    }
  });

  // Remove atributos data-* de todos os elementos
  const all = document.querySelectorAll("*");
  all.forEach((el) => {
    const attrNames = Array.from(el.attributes)
      .map((attr) => attr.name)
      .filter((name) => name.startsWith("data-"));

    for (const name of attrNames) {
      el.removeAttribute(name);
      strippedDataAttributes += 1;
    }
  });

  return { removedNodes, strippedDataAttributes };
}
