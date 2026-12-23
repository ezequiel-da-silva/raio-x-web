/**
 * Coleta de dados brutos de acessibilidade, executada no navegador via Playwright
 * (page.evaluate). A função é autocontida; as regras ficam em src/lib/analyzer/accessibility.ts.
 */

export type Rgb = [number, number, number];

export interface RawTextSample {
  selector: string;
  tag: string;
  snippet: string;
  color: Rgb;
  background: Rgb;
  fontSize: number;
  isBold: boolean;
  top: number;
}

export interface RawImageSample {
  selector: string;
  fileName: string;
  hasAlt: boolean;
  width: number;
  height: number;
  top: number;
}

export interface RawControlSample {
  selector: string;
  tag: string;
  name: string;
  isInline: boolean;
  isInsideText: boolean;
  width: number;
  height: number;
  top: number;
}

export interface RawHeadingSample {
  selector: string;
  level: number;
  text: string;
  top: number;
}

export interface RawAccessibilityData {
  texts: RawTextSample[];
  contrastSkipped: number;
  images: RawImageSample[];
  controls: RawControlSample[];
  headings: RawHeadingSample[];
}

export function collectAccessibilityData({
  captureHeight,
}: {
  captureHeight: number;
}): RawAccessibilityData {
  const MAX_TEXTS = 1500;
  const scrollY = window.scrollY || 0;

  const styleCache = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element): CSSStyleDeclaration => {
    let style = styleCache.get(el);
    if (!style) {
      style = window.getComputedStyle(el);
      styleCache.set(el, style);
    }
    return style;
  };

  const clean = (value: string | null | undefined, max = 60): string =>
    (value || "").replace(/\s+/g, " ").trim().slice(0, max);

  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\w-]{0,40}$/.test(el.id)) return `${tag}#${el.id}`;
    const classes = Array.from(el.classList)
      .filter((c) => /^[A-Za-z_][\w-]{0,40}$/.test(c))
      .slice(0, 2);
    return [tag, ...classes].join(".");
  };

  /* Cores: o canvas converte qualquer formato CSS (oklch, lab, color()) para sRGB */
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map<string, [number, number, number, number]>();
  const parseColor = (value: string): [number, number, number, number] => {
    const cached = colorCache.get(value);
    if (cached) return cached;
    let parsed: [number, number, number, number] = [0, 0, 0, 0];
    const rgb = value.match(
      /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/
    );
    if (rgb) {
      parsed = [
        Number(rgb[1]),
        Number(rgb[2]),
        Number(rgb[3]),
        rgb[4] === undefined ? 1 : Number(rgb[4]),
      ];
    } else if (ctx) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0)";
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      parsed = [data[0], data[1], data[2], data[3] / 255];
    }
    colorCache.set(value, parsed);
    return parsed;
  };

  const blend = (
    top: [number, number, number, number],
    bottom: [number, number, number]
  ): [number, number, number] => [
    top[0] * top[3] + bottom[0] * (1 - top[3]),
    top[1] * top[3] + bottom[1] * (1 - top[3]),
    top[2] * top[3] + bottom[2] * (1 - top[3]),
  ];

  /* Visibilidade: descarta itens recortados, fora da tela e só para leitores de tela */
  const isVisuallyShown = (el: Element, rect: DOMRect): boolean => {
    if (styleOf(el).visibility !== "visible") return false;
    let left = Math.max(rect.left, 0);
    let right = Math.min(rect.right, window.innerWidth);
    let top = rect.top;
    let bottom = rect.bottom;

    for (let node: Element | null = el; node; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      const style = styleOf(node);
      if (style.display === "none" || Number.parseFloat(style.opacity) < 0.05) return false;
      if (/^inset\((50|100)%/.test(style.clipPath)) return false;
      if (style.position === "absolute" && /^rect\((0|1)px/.test(style.clip)) return false;
      if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        const box = node.getBoundingClientRect();
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    return right - left > 2 && bottom - top > 2;
  };

  const isInCapture = (rect: DOMRect): boolean => {
    const top = rect.top + scrollY;
    return top >= -1 && top < captureHeight;
  };

  const isAriaHidden = (el: Element): boolean => Boolean(el.closest('[aria-hidden="true"]'));

  /* Camadas fora do fluxo e mídias que podem estar pintadas atrás de um texto */
  const layers: { el: Element; rect: DOMRect }[] = [];
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    const tag = el.tagName.toLowerCase();
    const isMedia = ["img", "video", "canvas", "iframe", "svg"].includes(tag);
    if (!isMedia) {
      if (el.closest("svg")) continue;
      const style = styleOf(el);
      if (style.position !== "absolute" && style.position !== "fixed") continue;
      if (style.backgroundImage === "none" && parseColor(style.backgroundColor)[3] === 0) {
        continue;
      }
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24 || !isInCapture(rect)) continue;
    if (Number.parseFloat(styleOf(el).opacity) < 0.05) continue;
    layers.push({ el, rect });
  }

  const hasPaintedPseudo = (el: Element): boolean =>
    ["::before", "::after"].some((pseudo) => {
      const style = window.getComputedStyle(el, pseudo);
      return (
        style.content !== "none" &&
        style.content !== "normal" &&
        style.position === "absolute" &&
        Number.parseFloat(style.width) > 24 &&
        Number.parseFloat(style.height) > 10 &&
        (style.backgroundImage !== "none" || parseColor(style.backgroundColor)[3] > 0)
      );
    });

  /** Fundo efetivo sob o texto; `null` quando não é uma cor sólida conhecida. */
  const resolveBackground = (
    el: Element,
    textRect: DOMRect
  ): [number, number, number] | null => {
    const stack: [number, number, number, number][] = [];
    let base: Element | null = null;

    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = styleOf(node);
      if (style.backgroundImage !== "none") return null;
      if (Number.parseFloat(style.opacity) < 1) return null;
      if (style.mixBlendMode !== "normal" || style.filter !== "none") return null;
      if (hasPaintedPseudo(node)) return null;
      const color = parseColor(style.backgroundColor);
      if (color[3] > 0) stack.push(color);
      if (color[3] >= 0.999) {
        base = node;
        break;
      }
    }

    const isOverLayer = layers.some(
      ({ el: layer, rect }) =>
        !layer.contains(el) &&
        (!base || base.contains(layer)) &&
        rect.left < textRect.right - 1 &&
        rect.right > textRect.left + 1 &&
        rect.top < textRect.bottom - 1 &&
        rect.bottom > textRect.top + 1
    );
    if (isOverLayer) return null;

    return stack.reduceRight<[number, number, number]>(
      (below, layer) => blend(layer, below),
      [255, 255, 255]
    );
  };

  /* 1) Textos: avalia o elemento que contém o texto, uma vez cada */
  const texts: RawAccessibilityData["texts"] = [];
  let contrastSkipped = 0;
  const seenTextParents = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

  while (walker.nextNode() && texts.length < MAX_TEXTS) {
    const textNode = walker.currentNode;
    const parent = textNode.parentElement;
    if (!parent || seenTextParents.has(parent) || !clean(textNode.textContent)) continue;
    const owner = parent.closest("h1, h2, h3, p, a, button");
    if (!owner || isAriaHidden(parent)) continue;
    if (parent.closest('button:disabled, [aria-disabled="true"], svg, noscript')) continue;

    const range = document.createRange();
    range.selectNodeContents(textNode);
    const rect = range.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || !isInCapture(rect)) continue;
    if (!isVisuallyShown(parent, rect)) continue;
    seenTextParents.add(parent);

    const style = styleOf(parent);
    const foreground = parseColor(
      style.getPropertyValue("-webkit-text-fill-color") || style.color
    );
    const background = foreground[3] < 0.05 ? null : resolveBackground(parent, rect);
    if (!background) {
      contrastSkipped += 1;
      continue;
    }

    texts.push({
      selector: describe(owner),
      tag: owner.tagName.toLowerCase(),
      snippet: clean(textNode.textContent),
      color: blend(foreground, background),
      background,
      fontSize: Number.parseFloat(style.fontSize) || 16,
      isBold: Number.parseInt(style.fontWeight, 10) >= 700,
      top: rect.top + scrollY,
    });
  }

  /* 2) Imagens */
  const images: RawAccessibilityData["images"] = [];
  for (const img of Array.from(document.querySelectorAll("img"))) {
    const rect = img.getBoundingClientRect();
    if (!isInCapture(rect) || !isVisuallyShown(img, rect) || isAriaHidden(img)) continue;
    if (["presentation", "none"].includes(img.getAttribute("role") || "")) continue;
    if (clean(img.getAttribute("alt"))) continue;
    if (
      clean(img.getAttribute("aria-label")) ||
      img.hasAttribute("aria-labelledby") ||
      clean(img.title)
    ) {
      continue;
    }
    const source = img.currentSrc || img.src || "";
    images.push({
      selector: describe(img),
      fileName: source.startsWith("data:")
        ? "imagem embutida"
        : clean(source.split(/[?#]/)[0].split("/").pop(), 50),
      hasAlt: img.hasAttribute("alt"),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      top: rect.top + scrollY,
    });
  }

  /* 3) Links e botões */
  const isRendered = (el: Element): boolean =>
    typeof el.checkVisibility === "function" ? el.checkVisibility() : true;

  const contentName = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
    if (!(node instanceof Element)) return "";
    if (node.getAttribute("aria-hidden") === "true") return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "style" || tag === "script") return "";
    if (tag !== "title" && !node.closest("svg") && !isRendered(node)) return "";
    const label = node.getAttribute("aria-label");
    if (label?.trim()) return label;
    if (tag === "img") return node.getAttribute("alt") || node.getAttribute("title") || "";
    return Array.from(node.childNodes).map(contentName).join(" ");
  };

  const accessibleName = (el: Element): string => {
    const labelledBy = (el.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent || "")
      .join(" ");
    return (
      clean(labelledBy) ||
      clean(el.getAttribute("aria-label")) ||
      clean(contentName(el)) ||
      clean(el.getAttribute("title"))
    );
  };

  const controls: RawAccessibilityData["controls"] = [];
  for (const el of Array.from(
    document.querySelectorAll<HTMLElement>('a[href], button, [role="button"]')
  )) {
    const rect = el.getBoundingClientRect();
    if (!isInCapture(rect) || !isVisuallyShown(el, rect) || isAriaHidden(el)) continue;
    const isInline = styleOf(el).display === "inline";
    const ownText = clean(el.textContent, 5000);
    const parentText = clean(el.parentElement?.textContent, 5000);
    controls.push({
      selector: describe(el),
      tag: el.tagName.toLowerCase(),
      name: accessibleName(el),
      isInline,
      isInsideText:
        isInline &&
        ownText.length > 0 &&
        (Boolean(el.closest("p")) ||
          Array.from(el.parentElement?.childNodes ?? []).some(
            (n) => n.nodeType === Node.TEXT_NODE && clean(n.textContent).length > 1
          )) &&
        parentText.length > ownText.length,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      top: rect.top + scrollY,
    });
  }

  /* 4) Headings da página inteira; os exclusivos de leitores de tela também contam */
  const headings: RawAccessibilityData["headings"] = [];
  for (const el of Array.from(
    document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')
  )) {
    if (isAriaHidden(el) || !isRendered(el) || styleOf(el).visibility !== "visible") continue;
    const text = accessibleName(el);
    if (!text) continue;
    const ariaLevel = Number.parseInt(el.getAttribute("aria-level") || "", 10);
    const tagLevel = /^h[1-6]$/i.test(el.tagName) ? Number(el.tagName[1]) : 2;
    headings.push({
      selector: describe(el),
      level: ariaLevel > 0 ? ariaLevel : tagLevel,
      text,
      top: el.getBoundingClientRect().top + scrollY,
    });
  }

  return { texts, contrastSkipped, images, controls, headings };
}
