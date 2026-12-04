export function contactAttachmentPreview(token: string, mimeType: string): string {
  const source = `?attachment=${encodeURIComponent(token)}`;
  const audio = mimeType.startsWith("audio/");
  const title = audio ? "Áudio do WhatsApp" : "Documento do WhatsApp";
  const player = audio
    ? `<audio controls preload="metadata" src="${source}">Seu navegador não exibiu o player.</audio>`
    : `<section aria-label="Prévia do PDF" data-source="${source}">
<div id="pages"><button id="previous" disabled>Anterior</button>
<span id="page-status" role="status">Carregando PDF…</span>
<button id="next" disabled>Próxima</button></div>
<div id="sheet"><canvas aria-label="Página do PDF"></canvas></div>
</section>
<script type="module" src="?previewAsset=viewer"></script>`;
  return `<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title>
<style>body{font:16px system-ui;color:#213343;margin:0;padding:16px}audio{width:100%}p{margin:12px 0 0}a{color:#006d73}
#pages{display:flex;align-items:center;justify-content:center;gap:12px;margin-bottom:8px}
#sheet{background:#eef2f5;height:calc(100dvh - 100px);overflow:auto;text-align:center}
canvas{display:block;max-width:100%;height:auto;margin:0 auto;background:white}</style>
${player}
<p><a href="${source}${audio ? "" : "&amp;inline=1"}" target="_blank" rel="noreferrer">Abrir em outra aba</a>
${audio ? "" : ` · <a href="${source}" target="_blank" rel="noreferrer">Baixar PDF</a>`}</p></html>`;
}

export const pdfPreviewViewer = `
import { getDocument, GlobalWorkerOptions } from "./whatsapp?previewAsset=pdf";
GlobalWorkerOptions.workerSrc = "?previewAsset=worker";
const section = document.querySelector("[data-source]");
const canvas = document.querySelector("canvas");
const status = document.querySelector("#page-status");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");
let pdf, pageNumber = 1;
async function render() {
  previous.disabled = next.disabled = true;
  try {
    const page = await pdf.getPage(pageNumber);
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.min(1200 / natural.width, 1800 / natural.height);
    const viewport = page.getViewport({ scale });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    status.textContent = "Página " + pageNumber + " de " + pdf.numPages;
  } catch {
    status.textContent = "Não foi possível exibir esta página.";
  }
  previous.disabled = pageNumber <= 1;
  next.disabled = pageNumber >= pdf.numPages;
}
previous.onclick = () => { pageNumber--; void render(); };
next.onclick = () => { pageNumber++; void render(); };
try {
  pdf = await getDocument({ url: section.dataset.source, isEvalSupported: false, useWasm: false }).promise;
  await render();
} catch {
  status.textContent = "Não foi possível carregar a prévia. Abra ou baixe o PDF abaixo.";
}`;
