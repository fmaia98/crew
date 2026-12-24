import type { ReviewMoment } from "@/shared/api";

export const ICON: Record<ReviewMoment["kind"], string> = { you: "◉", agent: "◆", commit: "●", test: "▲", edit: "✎", attempt: "✕" };
