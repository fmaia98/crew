import { describe, expect, test } from "bun:test";
import { avatarSvg } from "@/entities/agent";
import { avatarIconSvg, iconKey } from "@/entities/slack";

describe("an agent's own Slack app", () => {
  test("has one key per picture, whichever window drew it", () => {
    const paint = { background: "crimson", light: "white", clear: "transparent" };
    const drawn = (uid: string, color: "rose" | "teal" = "rose") => avatarIconSvg(avatarSvg({ color, face: "glasses" }, 88, uid), paint) ?? "";
    expect(avatarSvg({ color: "rose", face: "glasses" }, 88, "f_r_2_")).toContain('id="f_r_2_-skin"');
    expect(iconKey(drawn("f_r_2_"))).toBe(iconKey(drawn("f_r_3_")));
    const styled = (uid: string) =>
      avatarIconSvg(
        `<svg><defs><radialGradient id="${uid}-skin"/><clipPath id="${uid}-skin-2"/></defs><circle fill="url(&quot;#${uid}-skin&quot;)" clip-path="url(&quot;#${uid}-skin-2&quot;)"/></svg>`,
        paint,
      ) ?? "";
    expect(iconKey(styled("f_r_2_"))).toBe(iconKey(styled("f_r_7_")));
    const ids = [...styled("f_r_2_").matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(styled("f_r_2_")).toContain(`#${id}`);
    expect(iconKey(drawn("f_r_2_", "teal"))).not.toBe(iconKey(drawn("f_r_2_")));
  });
});
