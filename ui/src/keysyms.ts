/** X keysyms for typing a text: Latin-1 as it is, the rest by code point. */
export const keysyms = (text: string): number[] =>
  [...text.replace(/\r\n?/g, "\n")].map((c) => {
    const code = c.codePointAt(0)!;
    if (c === "\n") return 0xff0d;
    if (c === "\t") return 0xff09;
    return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? code : 0x01000000 | code;
  });

/** Ctrl, Alt and Super, with the physical key: a key noVNC pressed by its
 *  code is only released by that code. */
export const MODIFIERS: [number, string][] = [
  [0xffe3, "ControlLeft"], [0xffe4, "ControlRight"], [0xffe9, "AltLeft"], [0xffea, "AltRight"], [0xffeb, "MetaLeft"], [0xffec, "MetaRight"],
];

/** This device's own paste: Cmd+V on a Mac, Ctrl+V elsewhere. With Shift, or
 *  Ctrl+V on a Mac, it stays the other computer's paste of its own clipboard. */
export const isPaste = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean) =>
  e.key.toLowerCase() === "v" && !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);
