export const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(bytes > 100 * 1024 ** 3 ? 0 : 1);
export const pct = (n: number) => `${Math.round(n)}%`;
export const tilde = (path: string, home: string) => (home && path.startsWith(home) ? `~${path.slice(home.length)}` : path);
export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
