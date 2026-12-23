import { Attachment } from "./types";

// ---- Attachments -----------------------------------------------------------

const MAX_INLINE_BYTES = 8 * 1024 * 1024;

const RAW_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não consegui ler esse arquivo."));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

async function imageToJpegBase64(file: File, max = 1280): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponível.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return url.slice(url.indexOf(",") + 1);
}

/** Images are shrunk to 1280px JPEG to keep requests small. PDFs are sent as-is. */
export async function fileToAttachment(file: File): Promise<Attachment> {
  if (file.type === "application/pdf") {
    if (file.size > MAX_INLINE_BYTES) throw new Error(`${file.name} passa de 8 MB.`);
    return { name: file.name, mimeType: file.type, data: await fileToBase64(file) };
  }
  if (!file.type.startsWith("image/")) {
    throw new Error(`${file.name}: só imagens e PDFs são aceitos.`);
  }
  try {
    return { name: file.name, mimeType: "image/jpeg", data: await imageToJpegBase64(file) };
  } catch {
    if (RAW_IMAGE_TYPES.has(file.type) && file.size <= MAX_INLINE_BYTES) {
      return { name: file.name, mimeType: file.type, data: await fileToBase64(file) };
    }
    throw new Error(`Não consegui ler ${file.name}.`);
  }
}
