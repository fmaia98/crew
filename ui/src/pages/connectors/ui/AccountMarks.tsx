import { accountKey, accountText, type ConnectorAccount, entryFor, type Service, STATUS_LABEL } from "@/entities/connector";
import { ENGINE_NAME, EngineIcon } from "@/entities/engine";
import type { Engine } from "@/shared/api";

export const OWN: Engine[] = ["claude", "codex"];
export const HELD: Engine[] = ["opencode", "grok", "gemini", "antigravity"];

export function AccountMark({ account, size }: { account: ConnectorAccount; size: number }) {
  const engine: Engine = account.engine === "crew" ? (HELD.find((e) => account.engineName.startsWith(ENGINE_NAME[e])) ?? "opencode") : account.engine;
  return <EngineIcon engine={engine} size={size} />;
}

export function AccountMarks({ service, accounts }: { service: Service; accounts: ConnectorAccount[] }) {
  if (accounts.length < 2) return null;
  return (
    <span className="cx-who">
      {accounts.map((a) => {
        const status = entryFor(service, a)?.server.status;
        const tone = status === "connected" ? "on" : status === "failed" ? "bad" : status === "needs-auth" ? "warn" : "off";
        const says = status ? (STATUS_LABEL[status] ?? status).toLowerCase() : "not added";
        return (
          <span key={accountKey(a)} className={`cx-acct cx-acct-${tone}`} title={`${accountText(a)}: ${says}`}>
            <AccountMark account={a} size={12} />
            <span className="sr-only">
              {accountText(a)}: {says}
            </span>
          </span>
        );
      })}
    </span>
  );
}
