export const WEB_URL = /https?:\/\/(?:[^\s<>()[\]{}"`']|\([^\s<>()]*\))+/;

export function webHref(raw: string): string | null {
  if (!/^https?:\/\/[^\s\\]+$/i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}
