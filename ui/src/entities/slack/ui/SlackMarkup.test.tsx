import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SlackBody } from "./SlackMarkup";

describe("Slack markup in a watched message's words", () => {
  test("a member is named, and a word that is no member stays the word", () => {
    const named = renderToStaticMarkup(<SlackBody text="ask @USTRANGER to check" names={{ USTRANGER: "Ana" }} flat />);
    expect(named).toContain('class="slack-mention">@Ana<');
    expect(named).not.toContain("USTRANGER");
    const word = renderToStaticMarkup(<SlackBody text="deploy @UTC midnight, status @WIP" names={{}} flat />);
    expect(word).toContain("deploy @UTC midnight, status @WIP");
    expect(word).not.toContain("someone");
    expect(renderToStaticMarkup(<SlackBody text="deploy @UTC midnight" names={{}} />)).toContain("deploy @UTC midnight");
  });
});
