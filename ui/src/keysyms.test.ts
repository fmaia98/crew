import { expect, test } from "bun:test";
import { keysyms } from "./keysyms";

test("text becomes X keys, accents and emoji included", () => {
  expect(keysyms("aã\r\n€✂️".slice(0, 5))).toEqual([0x61, 0xe3, 0xff0d, 0x010020ac]);
  expect(keysyms("👇")).toEqual([0x0101f447]);
});
