import { describe, expect, test } from "bun:test";
import { keyEvent, toAddress, toPage } from "./browserView";

const key = (k: string, more = {}) => ({ key: k, code: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more });

describe("the Browser page", () => {
  test("an address is opened and anything else is searched", () => {
    expect(toAddress("instagram.com")).toBe("https://instagram.com");
    expect(toAddress(" http://a.b/c ")).toBe("http://a.b/c");
    expect(toAddress("localhost:5173/x")).toBe("http://localhost:5173/x");
    expect(toAddress("javascript:alert(1)")).toStartWith("https://www.google.com/search?q=javascript");
    expect(toAddress("corte de cabelo")).toBe("https://www.google.com/search?q=corte%20de%20cabelo");
    expect(toAddress("  ")).toBeNull();
  });
  test("a click lands where the scaled picture shows it", () => {
    expect(toPage({ x: 110, y: 70 }, { left: 10, top: 20, width: 400, height: 200 }, { width: 1200, height: 600 })).toEqual({ x: 300, y: 150 });
  });
  test("text is left to the text box, so ã and paste work", () => {
    expect(keyEvent(key("a"))).toBeNull();
    expect(keyEvent(key("Dead"))).toBeNull();
    expect(keyEvent(key("v", { ctrlKey: true }))).toBeNull();
    expect(keyEvent(key("Enter"))).toMatchObject({ windowsVirtualKeyCode: 13, text: "\r" });
    expect(keyEvent(key("Tab", { shiftKey: true }))).toMatchObject({ modifiers: 8 });
  });
});
