import type { Engine, Permission } from "@/shared/api";

export const permissionLabel = (p: Permission) => PERMISSIONS.find((x) => x.id === p)?.label ?? p;

export const PERMISSIONS: ({ id: Permission; label: string } & Record<Engine, string>)[] = [
  {
    id: "ask",
    label: "Ask first",
    claude: "Asks before commands and edits",
    codex: "Sandboxed to the folder, asks to go further",
    opencode: "Asks before commands, edits and web fetches",
    grok: "Asks before commands and edits",
    gemini: "Asks before commands and edits",
    antigravity: "Asks before commands and edits",
  },
  {
    id: "acceptEdits",
    label: "Accept edits",
    claude: "Edits files freely, asks before commands",
    codex: "Edits in the folder freely, asks to go further",
    opencode: "Edits files freely, asks before commands",
    grok: "Edits files freely, asks before commands",
    gemini: "Edits files freely, asks before commands",
    antigravity: "Edits files freely, asks before commands",
  },
  {
    id: "plan",
    label: "Plan only",
    claude: "Reads and plans, changes nothing",
    codex: "Read-only: looks, never changes",
    opencode: "OpenCode's plan agent: edits are refused",
    grok: "Grok's plan mode: edits are refused",
    gemini: "Edits are refused; commands ask for approval",
    antigravity: "Antigravity's plan mode: edits are refused",
  },
  {
    id: "full",
    label: "Full access",
    claude: "Never asks. Runs anything",
    codex: "No sandbox, never asks",
    opencode: "Never asks. Runs anything",
    grok: "Never asks. Runs anything",
    gemini: "Never asks. Runs anything",
    antigravity: "Never asks. Runs anything",
  },
];
