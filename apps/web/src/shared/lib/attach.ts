import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE } from "@/shared/api";

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function tooLarge(size: number): string | null {
  if (size <= MAX_ATTACHMENT_BYTES) return null;
  return `Too large: ${humanSize(size)}. The limit is ${humanSize(MAX_ATTACHMENT_BYTES)}.`;
}

export function tooMany(count: number): string | null {
  if (count <= MAX_ATTACHMENTS_PER_MESSAGE) return null;
  return `Too many files: ${count}. The limit is ${MAX_ATTACHMENTS_PER_MESSAGE} per message.`;
}

export const isInlineImage = (mime: string) => ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime);

export function pastedFiles(data: { files: ArrayLike<File>; types: readonly string[] } | null): File[] {
  if (!data?.files.length) return [];
  if (data.types.includes("text/html")) return [];
  return Array.from(data.files);
}

export const dragHasFiles = (data: { types: readonly string[] } | null) => !!data && Array.from(data.types).includes("Files");

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

export function base64ToBlob(data: string, mime: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export class Replies {
  private waiting = new Map<string, { resolve(msg: any): void; timer: ReturnType<typeof setTimeout> }>();
  private count = 0;

  ref(): string {
    return `u${Date.now().toString(36)}${(++this.count).toString(36)}`;
  }

  wait(ref: string, timeoutMs: number): Promise<any> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(ref, { error: "yardd did not answer in time." }), timeoutMs);
      this.waiting.set(ref, { resolve, timer });
    });
  }

  take(msg: any): boolean {
    if (typeof msg?.ref !== "string" || !this.waiting.has(msg.ref)) return false;
    this.settle(msg.ref, msg.op === "error" ? { ...msg, error: msg.message } : msg);
    return true;
  }

  failAll(error: string) {
    for (const ref of [...this.waiting.keys()]) this.settle(ref, { error });
  }

  private settle(ref: string, msg: any) {
    const w = this.waiting.get(ref);
    if (!w) return;
    this.waiting.delete(ref);
    clearTimeout(w.timer);
    w.resolve(msg);
  }
}
