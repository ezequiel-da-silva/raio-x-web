export type CodeKind = "js" | "css" | "html";

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
  "path",
  "circle",
  "rect",
  "line",
  "polygon",
  "polyline",
]);

function formatHtml(raw: string): string {
  const tokens = raw
    .replace(/>\s+</g, ">\n<")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  let indent = 0;
  const formatted: string[] = [];

  for (const line of tokens) {
    const isClosing = /^<\/[a-zA-Z0-9-]+>/.test(line);
    if (isClosing) {
      indent = Math.max(0, indent - 1);
    }

    formatted.push(`${"  ".repeat(indent)}${line}`);

    const openMatch = line.match(/^<([a-zA-Z0-9-]+)(\s|>)/);
    const isSelfClosing =
      line.endsWith("/>") ||
      (openMatch ? VOID_HTML_TAGS.has(openMatch[1].toLowerCase()) : false) ||
      /^<([a-zA-Z0-9-]+)[^>]*>.*<\/\1>$/.test(line);

    if (openMatch && !isClosing && !isSelfClosing && !line.startsWith("<!")) {
      indent += 1;
    }
  }

  return formatted.join("\n");
}

function formatBracedCode(raw: string, kind: "js" | "css"): string {
  let indent = 0;
  let bracketDepth = 0;
  let result = "";
  let inString: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      inString = ch;
      result += ch;
      continue;
    }

    if (ch === "[") {
      bracketDepth += 1;
      result += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      result += ch;
    } else if (ch === "{") {
      indent += 1;
      result = result.trimEnd() + " {\n" + "  ".repeat(indent);
    } else if (ch === "}") {
      indent = Math.max(0, indent - 1);
      result = result.trimEnd() + "\n" + "  ".repeat(indent) + "}";
    } else if (ch === ";") {
      result += ";\n" + "  ".repeat(indent);
    } else if (ch === ",") {
      if (kind === "css" || bracketDepth > 0) {
        result += ", ";
      } else {
        result += ",\n" + "  ".repeat(indent);
      }
    } else if (ch === "\n" || ch === "\r") {
      // Ignora quebras redundantes ao reformatar
    } else if (
      ch === " " &&
      (result.endsWith("\n" + "  ".repeat(indent)) || result.endsWith(", "))
    ) {
      // Evita espaço extra no início da linha ou após vírgula inline
    } else {
      result += ch;
    }
  }

  return result
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n")
    .trim();
}

/**
 * Garante leitura confortável em múltiplas linhas (indentação de 2 espaços) caso a IA retorne
 * o snippet minificado em uma única linha ou com poucas quebras.
 */
export function formatCodeSnippet(code: string, kind: CodeKind): string {
  const trimmed = code.trim();
  if (!trimmed) return "";

  const lines = trimmed.split("\n");
  const isAlreadyMultiline = lines.length >= 4 && trimmed.length / lines.length < 140;
  if (isAlreadyMultiline) {
    return trimmed;
  }

  if (kind === "html") {
    return formatHtml(trimmed);
  }

  return formatBracedCode(trimmed, kind);
}
