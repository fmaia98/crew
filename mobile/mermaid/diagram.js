"use strict";

import { boardGraphFromMermaid, mermaidLimits } from "../../ui/src/board/mermaidGraph";

const stage = document.getElementById("stage");
let generation = 0;
let activeImage;

const light = {
  bg: "#ffffff", fg: "#202124", muted: "#5e616a", line: "#5e616a",
  surface: "#f2f2f7", "surface-alt": "#e6e6eb", border: "#8e8e93", accent: "#005bc0",
};
const dark = {
  bg: "#1c1c1e", fg: "#f2f2f7", muted: "#aeaeb2", line: "#aeaeb2",
  surface: "#2c2c2e", "surface-alt": "#3a3a3c", border: "#8e8e93", accent: "#64aeff",
};

// Only the trusted page runs script. Agent input goes through Pele, and the
// SVG is displayed in an image document with links and images disabled.
globalThis.renderDiagram = async function (source, darkMode) {
  const request = ++generation;
  let url;
  try {
    const { svg, type } = pele.render(source, {
      ...mermaidLimits,
      fontFamily: "system-ui", fontSize: 14, links: false, images: false,
    });
    const theme = Object.entries(darkMode ? dark : light).map(([name, value]) => `--pele-${name}:${value}`).join(";");
    const themed = svg.replace(/^<svg\b[^>]*>/, (root) => `${root}<style>:root{${theme}}</style>`);
    url = URL.createObjectURL(new Blob([themed], { type: "image/svg+xml" }));
    const image = new Image();
    image.alt = "Mermaid diagram";
    image.src = url;
    await image.decode();
    if (request !== generation) return { superseded: true };

    stage.replaceChildren(image);
    if (activeImage) URL.revokeObjectURL(activeImage);
    activeImage = url;
    url = undefined;
    return { ok: true, canConvert: ["flowchart", "sequence", "state"].includes(type) };
  } catch (error) {
    const detail = (error instanceof Error ? error.message : String(error)).split("\n")[0];
    return {
      detail,
      line: error instanceof pele.PeleError ? error.line : 0,
      hasPreview: Boolean(activeImage),
    };
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
};

// The conversion is on demand. Only the semantic JSON crosses back to Swift.
globalThis.convertDiagram = function (source) {
  try {
    return { graph: boardGraphFromMermaid(pele.parse(source, mermaidLimits)) };
  } catch (error) {
    return { detail: (error instanceof Error ? error.message : String(error)).split("\n")[0] };
  }
};
