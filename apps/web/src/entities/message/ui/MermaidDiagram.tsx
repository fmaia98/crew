import { useEffect, useState } from "react";
import { mermaidLimits } from "@/shared/config";

let renderer: Promise<typeof import("pele")> | undefined;
export function loadRenderer() {
  return (renderer ??= import("pele").catch((error) => {
    renderer = undefined;
    throw error;
  }));
}

export class MermaidRenderError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

const theme = {
  bg: "--bg",
  fg: "--ink",
  muted: "--muted",
  line: "--muted",
  surface: "--fill",
  "surface-alt": "--side",
  border: "--line-strong",
  accent: "--info",
};

export async function renderMermaid(source: string) {
  const pele = await loadRenderer();
  const computed = getComputedStyle(document.documentElement);
  const variables = Object.entries(theme)
    .map(([name, token]) => `--pele-${name}:${computed.getPropertyValue(token).trim()}`)
    .join(";");
  try {
    const { svg, width, height, type } = pele.render(source, {
      ...mermaidLimits,
      fontFamily: getComputedStyle(document.body).fontFamily,
      fontSize: 14,
      links: false,
      images: false,
    });
    const themed = svg.replace(/^<svg\b[^>]*>/, (root) => `${root}<style>:root{${variables}}</style>`);
    return { url: URL.createObjectURL(new Blob([themed], { type: "image/svg+xml" })), width, height, diagramType: type };
  } catch (error) {
    if (error instanceof pele.PeleError) throw new MermaidRenderError(error.message, error.line);
    throw error;
  }
}

export function MermaidDiagram({ source, complete }: { source: string; complete: boolean }) {
  const [showSource, setShowSource] = useState(false);
  const [result, setResult] = useState<{ source: string; url?: string; width?: number; error?: boolean } | null>(null);
  const current = complete && result?.source === source ? result : null;
  const empty = !source.trim();

  useEffect(() => {
    if (!complete || empty) return;
    let live = true;
    let url: string | undefined;
    renderMermaid(source)
      .then((rendered) => {
        url = rendered.url;
        if (live) setResult({ source, ...rendered });
        else URL.revokeObjectURL(url);
      })
      .catch(() => {
        if (live) setResult({ source, error: true });
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, complete, empty]);

  const status = !complete
    ? "Waiting for the diagram to finish…"
    : empty
      ? "Empty Mermaid diagram."
      : current?.error
        ? "Could not render diagram. Source is shown below."
        : !current?.url
          ? "Drawing diagram…"
          : null;
  return (
    <div className="mermaid">
      <div className="mermaid-bar">
        <span className="muted small">Mermaid</span>
        {current?.url && (
          <button className="btn-text" type="button" aria-pressed={showSource} onClick={() => setShowSource(!showSource)}>
            {showSource ? "Show diagram" : "Show source"}
          </button>
        )}
      </div>
      {status && (
        <div className="mermaid-note muted small" role="status">
          {status}
        </div>
      )}
      {current?.url && !showSource ? (
        <div className="mermaid-image">
          <img src={current.url} width={current.width} alt="Mermaid diagram" onError={() => setResult({ source, error: true })} />
        </div>
      ) : (
        <pre className="code">{source}</pre>
      )}
    </div>
  );
}
