export interface ChangeBlock {
  before: string;
  after: string;
}

export function changeBlocks(before: string, after: string): ChangeBlock[] {
  const chunks = (text: string) => [...text.matchAll(/[\s\S]*?(?:\r?\n[ \t]*\r?\n|$)/g)].map(([block]) => block).filter(Boolean);
  const a = chunks(before);
  const b = chunks(after);
  if (a.length > 256 || b.length > 256) return [{ before, after }];
  const length = b.length + 1;
  const table = new Uint16Array((a.length + 1) * length);
  for (let x = a.length - 1; x >= 0; x--) {
    for (let y = b.length - 1; y >= 0; y--) {
      table[x * length + y] = a[x] === b[y] ? table[(x + 1) * length + y + 1] + 1 : Math.max(table[(x + 1) * length + y], table[x * length + y + 1]);
    }
  }
  const result: ChangeBlock[] = [];
  let x = 0,
    y = 0;
  let removed: string[] = [],
    added: string[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      result.push({ before: removed[i] ?? "", after: added[i] ?? "" });
    }
    removed = [];
    added = [];
  };
  while (x < a.length || y < b.length) {
    if (x < a.length && y < b.length && a[x] === b[y]) {
      flush();
      result.push({ before: a[x], after: b[y] });
      x++;
      y++;
    } else if (y === b.length || (x < a.length && table[(x + 1) * length + y] >= table[x * length + y + 1])) {
      removed.push(a[x++]);
    } else {
      added.push(b[y++]);
    }
  }
  flush();
  return result;
}

export function proposedRewrite(text: string): string | undefined {
  const match = text.match(/(?:^|\n)[ \t]*(`{3,}|~{3,})crew-rewrite[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?[ \t]*\1[ \t]*(?:\r?\n|$)/i);
  return match ? (match[2] ?? "") : undefined;
}
