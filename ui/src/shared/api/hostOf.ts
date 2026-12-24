import type { SessionMeta } from "./protocol";

export const hostOf = (s: SessionMeta | undefined) => s?.host || "local";
