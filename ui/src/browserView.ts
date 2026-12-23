// What the Browser page works out without a DOM.

/** What was typed in the address bar, as an address: a site, or a search. */
export function toAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/.test(text)) return `http://${text}`;
  if (/^[^\s/:]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

/** A point on the picture, as the page's own CSS pixels. */
export function toPage(at: { x: number; y: number }, shown: { left: number; top: number; width: number; height: number }, page: { width: number; height: number }) {
  return { x: ((at.x - shown.left) * page.width) / shown.width, y: ((at.y - shown.top) * page.height) / shown.height };
}

const KEYS: Record<string, number> = {
  Enter: 13, Backspace: 8, Tab: 9, Escape: 27, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
};

type Key = { key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean };

export const modifiers = (e: Omit<Key, "key" | "code">) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

/** The CDP event for a key that is not text, or null to let the text box take
 *  it: letters, dead keys, a phone's keyboard and paste all arrive as text. */
export function keyEvent(e: Key): Record<string, unknown> | null {
  const code = KEYS[e.key];
  const base = { type: "keyDown", key: e.key, code: e.code, modifiers: modifiers(e) };
  if (code) return { ...base, windowsVirtualKeyCode: code, ...(e.key === "Enter" ? { text: "\r" } : {}) };
  // The host's Chromium may not run on this keyboard's system: name the edit.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") return { ...base, windowsVirtualKeyCode: 65, commands: ["selectAll"] };
  return null;
}
