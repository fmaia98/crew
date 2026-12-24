import type { Status } from "@/shared/api";

export const STATUS_LABEL: Record<Status, string> = {
  idle: "Idle",
  queued: "Queued",
  running: "Running",
  needs_approval: "Needs approval",
  error: "Error",
};
