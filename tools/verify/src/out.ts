import { writeSync } from "node:fs";

export interface Problem {
  code: string;
  msg: string;
  hint?: string;
}

export type Result = Record<string, unknown> & { ok: boolean; problems?: Problem[]; hint?: string };

export class Fail extends Error {
  constructor(
    public problems: Problem[],
    public extra: Record<string, unknown> = {},
  ) {
    super(problems.map((p) => p.msg).join("; "));
  }
}

export class Usage extends Error {}

export const fail = (code: string, msg: string, hint?: string, extra: Record<string, unknown> = {}): never => {
  throw new Fail([{ code, msg, hint }], extra);
};

export function print(obj: Result, command: string): number {
  const body = { command, ...obj, problems: obj.problems ?? [] };
  const text = `${JSON.stringify(body, null, 2)}\n`;
  const buf = Buffer.from(text);
  let off = 0;
  while (off < buf.length) {
    try {
      off += writeSync(1, buf, off);
    } catch (e: any) {
      if (e?.code === "EAGAIN") continue;
      throw e;
    }
  }
  return obj.ok ? 0 : 1;
}
