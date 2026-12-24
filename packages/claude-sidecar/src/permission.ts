export const PERMISSION_MODE: Record<string, string> = {
  ask: "default",
  acceptEdits: "acceptEdits",
  plan: "plan",
  full: "bypassPermissions",
};

export function modeFor(wanted: unknown, startMode: string, firstTurn: boolean): string | null {
  if (typeof wanted !== "string" || !wanted) return null;
  if (firstTurn && wanted === startMode) return null;
  return PERMISSION_MODE[wanted] ?? "default";
}
