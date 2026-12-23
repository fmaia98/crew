/** X keysyms for typing a text: Latin-1 as it is, the rest by code point. */
export const keysyms = (text: string): number[] =>
  [...text.replace(/\r\n?/g, "\n")].map((c) => {
    const code = c.codePointAt(0)!;
    if (c === "\n") return 0xff0d;
    if (c === "\t") return 0xff09;
    return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? code : 0x01000000 | code;
  });
