import type { MessageOrigin, SlackAgentApp, SlackAppMember, SlackOrigin, SlackView } from "@/shared/api";

const foldName = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function matchingMembers(people: SlackAppMember[], query: string): SlackAppMember[] {
  const needle = foldName(query.trim().replace(/^@/, ""));
  if (!needle) return [];
  const words = needle.split(/\s+/);
  return people.filter((person) => {
    const fields = [person.name, person.realName, person.handle, person.id].map(foldName);
    return words.every((word) => fields.some((field) => field.includes(word)));
  });
}

export type Tone = "ok" | "warn" | "bad" | "muted";

export function slackStatus(view: SlackView): { label: string; tone: Tone; line: string } {
  const me = view.me;
  const intro = "Your direct messages and the channels you choose";
  if (!me) return { label: "Not connected", tone: "muted", line: intro };
  const team = me.teamName ? ` in ${me.teamName}` : "";
  if (me.step === "install") return { label: "Approve in Slack", tone: "warn", line: `Your app is made${team}. Approve it in Slack.` };
  if (me.step === "appToken")
    return { label: "One step left", tone: "warn", line: `Approved${me.userName ? ` by ${me.userName}` : ""}${team}. Paste its connection token.` };
  switch (me.state) {
    case "connected":
      return { label: "Connected", tone: "ok", line: `As @${me.handle || me.userName || "you"}${team}` };
    case "error":
      return { label: "Not working", tone: "bad", line: me.error || "The connection failed." };
    default:
      return { label: "Connecting…", tone: "muted", line: me.teamName ? `To ${me.teamName}` : "Opening Socket Mode" };
  }
}

export function mySteps(view: SlackView): { steps: string[]; at: number } {
  const steps = ["Token", "Approve", "Connect"];
  const me = view.me;
  return { steps, at: !me ? 0 : me.step === "install" ? 1 : me.step === "appToken" ? 2 : steps.length };
}

export function isSlack(origin: MessageOrigin | undefined): origin is SlackOrigin {
  return origin?.kind === "slack";
}

export function slackFrom(origin: SlackOrigin): string {
  if (origin.sharedDm) return "Via Slack";
  const who = origin.userName || origin.user || "someone";
  const place = origin.channelName || origin.channel;
  if (origin.watched) {
    const n = origin.count ?? 1;
    return [`Watched on Slack`, place, n === 1 ? `from ${who}` : `${n} messages`].filter(Boolean).join(" · ");
  }
  return place ? `From ${who} on Slack · ${place}` : `From ${who} on Slack`;
}

export function allowedSummary(view: SlackView): string {
  const n = view.allowed.length;
  if (n === 0) return "Whoever approves an agent's app can request tool use. Other people need approval in the place session.";
  if (n === 1) return `Only ${view.allowed[0].name}.`;
  return `${n} people.`;
}

export function setupSteps(view: SlackView | null | undefined, app: SlackAgentApp | undefined): string[] {
  const http = app ? !!app.eventsUrl : !!view?.publicUrl;
  return http ? ["Token", "Approve"] : ["Token", "Approve", "Connect"];
}

export function hostSlack(view: SlackView | null | undefined, host: string): Pick<SlackView, "workspaces" | "canRedirect" | "publicUrl"> | null {
  if (!view) return null;
  if (host === "local") return view;
  return view.hosts?.[host] ?? { workspaces: [], canRedirect: false, publicUrl: "" };
}

export function tokensNeeded(view: Pick<SlackView, "canRedirect" | "publicUrl"> | null | undefined): number {
  return 1 + (view?.canRedirect ? 0 : 1) + (view?.publicUrl ? 0 : 1);
}

export interface AvatarPaint {
  background: string;
  light: string;
  clear: string;
}

const paint = (c: string) => (/^[#a-zA-Z0-9(),.%\s-]{1,64}$/.test(c.trim()) ? c.trim() : null);

export function stableIds(face: string): string {
  const names = new Map<string, string>();
  for (const m of face.matchAll(/\sid="([^"]+)"/g)) if (!names.has(m[1])) names.set(m[1], `face-${names.size}`);
  if (!names.size) return face;
  const ids = [...names.keys()].sort((a, b) => b.length - a.length).map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return face.replace(new RegExp(`(\\sid="|#)(${ids.join("|")})(?![\\w-])`, "g"), (_, lead: string, id: string) => lead + names.get(id));
}

export function avatarIconSvg(face: string, colors: AvatarPaint, px = 1024): string | null {
  const bg = paint(colors.background);
  if (!bg) return null;
  const light = paint(colors.light) ?? "transparent";
  const clear = paint(colors.clear) ?? "transparent";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24">` +
    `<defs><linearGradient id="yard-light" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="0.7" stop-color="${clear}"/></linearGradient></defs>` +
    `<rect width="24" height="24" fill="${bg}"/><rect width="24" height="24" fill="url(#yard-light)"/>` +
    stableIds(face) +
    `</svg>`
  );
}

export function sendsIcon(key: string, has: string, tried: string, hostOnline: boolean): boolean {
  return hostOnline && key !== has && key !== tried;
}

export function iconKey(svg: string): string {
  let a = 0x811c9dc5;
  let b = (0x01000193 ^ svg.length) >>> 0;
  for (let i = 0; i < svg.length; i++) {
    const c = svg.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return `v1-${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}
