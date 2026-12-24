import type { Quote, Snippet } from "@/entities/draft";
import type { Attachment } from "@/shared/api";

export interface PendingFile {
  key: string;
  name: string;
  size: number;
  file?: File;
  preview?: string;
  state: "uploading" | "ready" | "error";
  error?: string;
}

export type Upload = { target: string; promise: Promise<Attachment> };
export type ComposerDraft = {
  text: string;
  quotes: (Quote & { key: string })[];
  snippets: (Snippet & { key: string })[];
  files: PendingFile[];
  uploads: Map<string, Upload>;
};
