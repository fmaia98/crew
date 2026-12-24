import type { ConnectorEngine, Engine } from "@/shared/api";

export const branchKey = (host: string, cwd: string) => `${host}\n${cwd}`;
export const mcpKey = (host: string, engine: ConnectorEngine, account = "default") => `${host}\n${engine}\n${account}`;
export const mcpAuthKey = (host: string, engine: ConnectorEngine, account: string, server: string) => `${mcpKey(host, engine, account)}\n${server}`;
export const loginKey = (host: string, engine: Engine, account = "default") =>
  account === "default" ? `${host}\n${engine}` : `${host}\n${engine}\n${account}`;
