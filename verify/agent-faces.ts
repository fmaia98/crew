import { chromium } from "playwright";
import { AGENT_FACES, AGENT_RGB, avatarSvg } from "../ui/src/entities/agent/lib/faces";
import type { AgentColor } from "../ui/src/shared/api/protocol";

const output = new URL("../mobile/Crew/Assets.xcassets/AgentFaces.imageset/agent-faces.pdf", import.meta.url).pathname;
const size = 192;
const colors = Object.keys(AGENT_RGB) as AgentColor[];
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: size * AGENT_FACES.length, height: size * colors.length } });
  const cells = colors.flatMap((color) => AGENT_FACES.map((face) => avatarSvg({ color, face }, size)));
  await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${AGENT_FACES.length},${size}px);}</style>${cells.join("")}`);
  await page.pdf({ path: output, width: size * AGENT_FACES.length, height: size * colors.length, omitBackground: true, printBackground: true });
} finally {
  await browser.close();
}
