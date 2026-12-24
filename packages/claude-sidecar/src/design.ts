export const DESIGN_ENV = { CLAUDE_CODE_ARTIFACT: "1" } as const;

export const DESIGN_TOOLS = ["Artifact", "ArtifactComments", "ArtifactData", "mcp__claude-artifacts"];

const PUBLISH = "mcp__claude-artifacts__publish_files";
const ARTIFACT_URL = /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]+$/;

export function designPrompt(frames: string): string {
  return `You are a design sub-session in Crew. Another session asked for this design and is waiting for it.
- Make the design as one Claude Design project with your Artifact tool. Make the project once, then add to it on later rounds rather than starting a new one.
- One board per frame. Title each board "<direction> · <device>" (for example "A · desktop", "B · iPhone"). Desktop frames are 1440x900 and iPhone frames 390x844 unless the brief says otherwise.
- After each publish, also write every frame as one self-contained HTML file (inline CSS, no scripts, no claude.ai runtime) to ${frames}/<direction>-<device>.html, for example ${frames}/B-iphone.html. Crew shows these to the user. Overwrite them on later rounds.
- Read the repository for its tokens, components and screens, but change no file outside ${frames}: the other session builds what you design.
- End each round with the project's link and one line per direction.`;
}

export type DesignLine =
  { type: "design"; link: { url: string; title: string; updatedAt?: string } } | { type: "design"; published: { url?: string; version?: string } };

export function designAvailable(commands: { name?: string }[] | undefined): boolean {
  return (commands ?? []).some((c) => typeof c?.name === "string" && c.name.startsWith("artifact-"));
}

function resultJson(content: unknown): Record<string, any> | null {
  const texts =
    typeof content === "string" ? [content] : Array.isArray(content) ? content.map((b: any) => (b?.type === "text" ? String(b.text ?? "") : "")) : [];
  for (const text of texts) {
    try {
      const v = JSON.parse(text);
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch {}
  }
  return null;
}

export function createDesign() {
  const publishing = new Set<string>();
  let lastLink = "";

  return {
    message(m: any): DesignLine[] {
      if (m?.parent_tool_use_id) return [];
      if (m?.type === "system" && m.subtype === "session_metadata") {
        const out: DesignLine[] = [];
        for (const a of m.metadata?.artifacts ?? []) {
          const url = String(a?.url ?? "");
          if (!ARTIFACT_URL.test(url)) continue;
          const link = { url, title: String(a?.title ?? ""), ...(a?.updated_at ? { updatedAt: String(a.updated_at) } : {}) };
          const key = JSON.stringify(link);
          if (key === lastLink) continue;
          lastLink = key;
          out.push({ type: "design", link });
        }
        return out;
      }
      const content = m?.message?.content;
      if (!Array.isArray(content)) return [];
      if (m.type === "assistant") {
        for (const b of content) if (b?.type === "tool_use" && b.name === PUBLISH) publishing.add(b.id);
        return [];
      }
      if (m.type === "user") {
        const out: DesignLine[] = [];
        for (const b of content) {
          if (b?.type !== "tool_result" || !publishing.delete(b.tool_use_id)) continue;
          if (b.is_error) continue;
          const r = resultJson(b.content);
          const url = typeof r?.url === "string" && ARTIFACT_URL.test(r.url) ? r.url : undefined;
          const version = typeof r?.version === "string" ? r.version : undefined;
          out.push({ type: "design", published: { ...(url ? { url } : {}), ...(version ? { version } : {}) } });
        }
        return out;
      }
      return [];
    },
  };
}
