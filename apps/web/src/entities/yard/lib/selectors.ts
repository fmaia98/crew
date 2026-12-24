import type { AccountEntry, Models, Usage } from "@/shared/api";
import type { State } from "../model/state";

export const EMPTY_MODELS: Models = { claude: [], codex: [] };
const NO_USAGE: Usage = {};
const NO_ACCOUNTS: AccountEntry[] = [];

export const accountsOn = (state: State, host: string): AccountEntry[] => state.accounts[host] ?? NO_ACCOUNTS;

export const historyLoaded = (state: State, id: string): boolean => (state.threads[id]?.next ?? -1) >= 0;
export const modelsOn = (state: State, host: string): Models => state.models[host] ?? EMPTY_MODELS;
export const usageOn = (state: State, host: string): Usage => state.usage[host] ?? NO_USAGE;
export const homeOn = (state: State, host: string): string => state.home[host] ?? "";
export const hostName = (state: State, host: string): string =>
  host === "local" ? state.host.local?.name || state.localName || "This Mac" : (state.hosts.find((h) => h.id === host)?.name ?? host);
export const hostErrorText = (state: State, host: string | undefined, message: string): string =>
  host && host !== "local" && message.startsWith("unknown op")
    ? `${hostName(state, host)} runs an older Crew. Use Update Crew on its card in Hosts, then try again.`
    : message;
export const hostOnline = (state: State, host: string): boolean =>
  host === "local" ? state.connected : state.connected && !state.linkDown[host] && state.hosts.some((h) => h.id === host && h.status === "connected");

export function voiceHostOrder(state: State, own: string): string[] {
  return [...new Set([own, "local", ...state.hosts.map((h) => h.id)])].filter((id) => hostOnline(state, id));
}
