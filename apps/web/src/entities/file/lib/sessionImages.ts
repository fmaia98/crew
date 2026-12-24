import type { Attachment, Item } from "@/shared/api";
import { fileTarget, imageMime, isInlineImage } from "@/shared/lib";

export type SessionImage = { key: string; name: string; attachment: Attachment } | { key: string; name: string; path: string };

export function linkedImage(path: string): SessionImage | undefined {
  const target = fileTarget(path);
  if (!target) return;
  const clean = target.replace(/#L\d.*$/, "").replace(/(?::\d+(?:-\d+)?){1,2}$/, "");
  const name = clean.split("/").pop() || clean;
  if (imageMime(name)) return { key: `file:${clean}`, path: clean, name };
}

export function attachedImage(attachment: Attachment): SessionImage {
  return { key: `attachment:${attachment.id}`, name: attachment.name, attachment };
}

export function sessionImages(items: Item[]): SessionImage[] {
  const images = new Map<string, SessionImage>();
  const add = (image?: SessionImage) => {
    if (image && !images.has(image.key)) images.set(image.key, image);
  };
  for (const item of items) {
    if (item.kind === "user") {
      for (const attachment of item.attachments ?? []) if (isInlineImage(attachment.mime) || imageMime(attachment.name)) add(attachedImage(attachment));
    } else if (item.kind === "diff") {
      for (const file of item.files) if (file.kind !== "delete") add(linkedImage(file.path));
    } else if (item.kind === "tool" && item.state === "ok" && (item.toolKind === "read" || item.toolKind === "edit")) {
      add(linkedImage(item.detail));
    } else if (item.kind === "assistant" && !item.streaming) {
      for (const match of item.text.matchAll(/\]\((<[^>]+>|[^)]+)\)|`([^`\n]+)`/g)) add(linkedImage(match[1] ?? match[2]));
    }
  }
  return [...images.values()];
}
