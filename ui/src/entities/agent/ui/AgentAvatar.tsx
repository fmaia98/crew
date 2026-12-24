import { type CSSProperties, createElement, type ReactElement, useId, useMemo, useRef } from "react";
import type { Agent } from "@/shared/api";
import { blinkDelay, detailFor, faceOf, faceTree, type SvgNode } from "../lib/faces";
import { useFollowPointer } from "../model/followPointer";

const AVATAR_PX = { xs: 14, sm: 20, md: 32, lg: 48, xl: 88 } as const;

function svgElement(n: SvgNode, key = 0): ReactElement {
  const props: Record<string, string | number> = { key };
  for (const [k, v] of Object.entries(n.attrs)) props[k === "class" ? "className" : k.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())] = v;
  return createElement(n.tag, props, ...n.children.map((c, i) => svgElement(c, i)));
}

export function AgentAvatar({
  agent,
  size = "md",
  busy = false,
  still = false,
}: {
  agent: Pick<Agent, "color"> & Partial<Pick<Agent, "face" | "id">>;
  size?: keyof typeof AVATAR_PX;
  busy?: boolean;
  still?: boolean;
}) {
  const face = faceOf({ face: agent.face ?? "", id: agent.id ?? "" });
  const px = AVATAR_PX[size];
  const uid = `f${useId().replace(/[^\w-]/g, "")}`;
  const svg = useMemo(() => {
    const tree = faceTree({ color: agent.color, face }, detailFor(px), uid);
    tree.attrs = { ...tree.attrs, width: px, height: px };
    return svgElement(tree);
  }, [agent.color, face, px, uid]);
  const ref = useRef<HTMLSpanElement>(null);
  useFollowPointer(ref, (size === "lg" || size === "xl") && !still);
  const style = { "--blink-delay": `${blinkDelay(agent.id ?? agent.color)}s` } as CSSProperties;
  return (
    <span ref={ref} className={`agent-avatar agent-avatar-${size}${busy ? " is-busy" : ""}${still ? " is-still" : ""}`} style={style} aria-hidden="true">
      {svg}
    </span>
  );
}
