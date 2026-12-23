import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let executablePathPromise: Promise<string> | null = null;

async function extractChromium(): Promise<string> {
  const { default: serverlessChromium } = await import("@sparticuz/chromium");
  try {
    return await serverlessChromium.executablePath();
  } catch (err) {
    // Um arquivo pela metade seria tratado como pronto na próxima tentativa
    await Promise.all(
      ["chromium", "fonts", "al2023"].map((name) =>
        rm(join(tmpdir(), name), { recursive: true, force: true })
      )
    ).catch(() => undefined);
    throw err;
  }
}

/**
 * Extrai o Chromium uma única vez por instância. A biblioteca só verifica se o arquivo existe
 * em /tmp; sem compartilhar a Promise, uma requisição simultânea executaria o binário ainda
 * em gravação (spawn ETXTBSY).
 */
export function getServerlessChromiumPath(): Promise<string> {
  executablePathPromise ??= extractChromium().catch((err) => {
    executablePathPromise = null;
    throw err;
  });
  return executablePathPromise;
}
