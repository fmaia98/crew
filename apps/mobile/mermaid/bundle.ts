import { createHash } from "node:crypto";

const here = import.meta.dir;
const web = await Bun.file(`${here}/../../web/node_modules/pele/package.json`).json();
const mobile = await Bun.file(`${here}/../node_modules/pele/package.json`).json();
if (mobile.version !== web.version) {
  throw new Error("The iOS Mermaid renderer must use the web app’s pinned Pele version.");
}

const read = async (path: string) => (await Bun.file(`${here}/${path}`).text()).replace(/\r\n?/g, "\n");
const rendererBuild = await Bun.build({
  entrypoints: [`${here}/diagram.js`],
  format: "iife",
  target: "browser",
});
if (!rendererBuild.success || rendererBuild.outputs.length !== 1) throw new Error("Could not bundle the native Mermaid renderer.");

const [template, style, library, renderer, license] = await Promise.all([
  read("page.html"),
  read("diagram.css"),
  read("../node_modules/pele/dist/pele.global.js"),
  rendererBuild.outputs[0].text(),
  read("../node_modules/pele/LICENSE"),
]);
const scripts = [library, renderer];
if (scripts.some((script) => /<\/script/i.test(script)) || /<\/style/i.test(style)) {
  throw new Error("The Mermaid bundle contains an HTML closing tag in its scripts or stylesheet.");
}

const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const policy = [
  "default-src 'none'",
  `script-src ${scripts.map(hash).join(" ")}`,
  `style-src ${hash(style)}`,
  "img-src blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
const html = template
  .replace("@@POLICY@@", () => policy)
  .replace("@@STYLE@@", () => style)
  .replace("@@SCRIPTS@@", () => scripts.map((script) => `<script>${script}</script>`).join("\n"));
const output = `${here}/../Crew/Generated/Mermaid`;
await Bun.write(`${output}/CrewMermaid.html`, html);
await Bun.write(`${output}/CrewMermaid-Pele-LICENSE.txt`, license);
