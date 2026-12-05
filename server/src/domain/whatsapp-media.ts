export const cardUploadLimit = 16_000_000;

const png = Buffer.from("89504e470d0a1a0a", "hex");

export function detectWhatsAppMedia(bytes: Buffer) {
  if (!bytes.length || bytes.length > cardUploadLimit) return null;
  if (bytes.length <= 5_000_000) {
    if (bytes.subarray(0, 8).equals(png)) return { kind: "image", mimeType: "image/png" } as const;
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
      return { kind: "image", mimeType: "image/jpeg" } as const;
    }
  }
  const signature = bytes.subarray(0, 8).toString("ascii");
  if (signature.startsWith("%PDF-")) return { kind: "document", mimeType: "application/pdf" } as const;
  if (signature.startsWith("OggS") && bytes.subarray(0, 512).includes("OpusHead")) {
    return { kind: "audio", mimeType: "audio/ogg" } as const;
  }
  if (signature.startsWith("ID3") || (bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224)) {
    return { kind: "audio", mimeType: "audio/mpeg" } as const;
  }
  return null;
}

/** How the HubSpot Inbox should preview a mirrored WhatsApp file (custom channels `fileUsageType`). */
export function hubSpotFileUsage(kind: string, isVoice: boolean) {
  if (kind === "image") return "IMAGE" as const;
  if (kind === "audio") return isVoice ? "VOICE_RECORDING" as const : "AUDIO" as const;
  return "OTHER" as const;
}

const extensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf", "audio/ogg": "ogg", "audio/mpeg": "mp3",
};

/** File name for the HubSpot copy: the sender's name for documents, a neutral one otherwise. */
export function hubSpotFileName(messageId: string, mimeType: string, filename?: string | null) {
  const extension = extensions[mimeType] ?? "bin";
  if (filename && filename.toLowerCase().endsWith(`.${extension}`)) return filename;
  return `zapspot-${messageId}.${extension}`;
}
