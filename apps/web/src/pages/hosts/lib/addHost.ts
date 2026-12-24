export const HOST_NAME_LIMIT = 40;

export function nameFromDestination(dest: string): string {
  const host = dest.trim().replace(/^.*@/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
  if (host.includes(":") && /^\[?[0-9a-f:.]+\]?$/i.test(host)) return host.replace(/^\[|\]$/g, "");
  return host.split(".")[0] ?? "";
}
