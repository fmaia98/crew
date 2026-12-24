import type { ReviewTarget } from "../lib/review";

export type Sent = { chapter: string; kind: "ask" | "comment"; prompt: string; label: string; quiet?: boolean };
export type Composer = { chapter: string; kind: "ask" | "comment"; target: ReviewTarget; text: string };
