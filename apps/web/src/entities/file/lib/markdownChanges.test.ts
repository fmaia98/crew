import { expect, test } from "bun:test";
import { changeBlocks, proposedRewrite } from "./markdownChanges";

test("accept or reject changed paragraphs without changing adjacent source bytes", () => {
  const original = "Old paragraph\n\nKeep me\n\nRemove me";
  const proposal = "Better paragraph\n\nKeep me\n\n";
  const blocks = changeBlocks(original, proposal);
  expect(blocks).toEqual([
    { before: "Old paragraph\n\n", after: "Better paragraph\n\n" },
    { before: "Keep me\n\n", after: "Keep me\n\n" },
    { before: "Remove me", after: "" },
  ]);
  expect(blocks.map((block, index) => (index === 0 ? block.before : block.after)).join("")).toBe("Old paragraph\n\nKeep me\n\n");
});

test("a proposal may contain a shorter Markdown fence, or remove the whole selection", () => {
  expect(proposedRewrite("Here's the replacement\n````crew-rewrite\n```ts\nhi()\n```\n````")).toBe("```ts\nhi()\n```");
  expect(proposedRewrite("```crew-rewrite\n```")).toBe("");
  expect(proposedRewrite("```md\nnot labeled\n```")).toBeUndefined();
});
