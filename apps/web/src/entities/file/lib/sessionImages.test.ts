import { expect, test } from "bun:test";
import { sessionImages } from "./sessionImages";

test("session filmstrip includes each linked, read, written and attached image", () => {
  const images = sessionImages([
    {
      kind: "assistant",
      key: "a",
      itemId: "a",
      streaming: false,
      text: "[Before](./before.png) and `./before.png`. [Website](https://example.test/secret.png)",
    },
    { kind: "tool", key: "t", itemId: "t", title: "Read", detail: "after.png", toolKind: "read", state: "ok" },
    { kind: "diff", key: "d", files: [{ path: "saved.jpg", diff: "", kind: "add" }] },
    { kind: "user", key: "u", text: "See this", attachments: [{ id: "att", path: "/tmp/phone.png", name: "phone.png", size: 10, mime: "image/png" }] },
  ]);
  expect(images.map((image) => image.name)).toEqual(["before.png", "after.png", "saved.jpg", "phone.png"]);
});
