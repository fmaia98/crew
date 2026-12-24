import { type ReactNode, useRef, useState } from "react";
import { ENGINE_NAME, EngineIcon, percentText, resetGroups, resetText } from "@/entities/engine";
import type { Engine } from "@/shared/api";
import { chipMeter, type ResetAnswer, type Row, type SubscriptionSource, subscriptionRows, target, type UsageAccount } from "../lib/rows";
import { useNow } from "../model/useNow";
import { UsageCard } from "./UsageCard";

export function UsageBar({
  sources,
  selected,
  onManageAccounts,
  onManage,
  onRefresh,
  onReset,
  hostStatus,
}: {
  sources: SubscriptionSource[];
  selected?: UsageAccount;
  hostStatus?: ReactNode[];
  onManageAccounts(): void;
  onManage(host: string): void;
  onRefresh(host: string, engine: Engine, account: string): Promise<{ error?: string }>;
  onReset(host: string, engine: Engine, account: string, id: string | null): Promise<ResetAnswer>;
}) {
  const now = useNow();
  const rows = subscriptionRows(sources, now);
  const [open, setOpen] = useState<string>();
  const chips = useRef(new Map<string, HTMLButtonElement>());
  const anchor = useRef<HTMLButtonElement | null>(null);
  if (!rows.length && !hostStatus?.length) return null;
  const resets = new Map(rows.map((r) => [r.key, r.loggedIn === false ? { groups: [], spent: 0 } : resetGroups(r.engine, r.usage, now)]));
  const soonest = [...resets.values()]
    .flatMap((r) => r.groups)
    .filter((g) => g.expiresAt != null)
    .sort((a, b) => a.expiresAt! - b.expiresAt!)[0];
  const selectedName = selected && sources.find((s) => s.host === selected.host)?.accounts.find((a) => a.id === selected.account)?.name;
  const isSelected = (r: Row) =>
    !!selected && r.engine === selected.engine && (r.account ?? "Default").toLowerCase() === (selectedName ?? "Default").toLowerCase();
  const row = rows.find((r) => r.key === open);
  anchor.current = open ? (chips.current.get(open) ?? null) : null;
  return (
    <footer className="usage-bar" aria-label="Plan usage and host status">
      <div className="usage-accounts">
        {rows.map((r) => {
          const top = chipMeter(r);
          const held = resets.get(r.key)!.groups;
          const count = held.reduce((n, g) => n + g.count, 0);
          const dot = held.some((g) => g === soonest);
          const [first, second] = r.loggedIn === false ? [] : r.meters;
          return (
            <button
              type="button"
              key={r.key}
              ref={(el) => {
                if (el) chips.current.set(r.key, el);
                else chips.current.delete(r.key);
              }}
              className="usage-chip"
              aria-label={`${r.name} usage`}
              aria-haspopup="dialog"
              aria-expanded={open === r.key}
              aria-current={isSelected(r) || undefined}
              title={
                r.loggedIn === false
                  ? undefined
                  : r.meters.map((m) => `${m.label}: ${percentText(m.percent)} · ${resetText(m.resetsAt, now)}`).join("\n") || undefined
              }
              onClick={() => setOpen(open === r.key ? undefined : r.key)}
            >
              <EngineIcon engine={r.engine} size={12} />
              <span className="usage-chip-name">
                {ENGINE_NAME[r.engine]} {r.account ?? "Default"}
              </span>
              {first && (
                <span className="usage-chip-meters" aria-hidden="true">
                  <span>
                    <span className={`level-${first.level}`} style={{ width: `${first.percent}%` }} />
                  </span>
                  {second && (
                    <span>
                      <span className={`level-${second.level}`} style={{ width: `${second.percent}%` }} />
                    </span>
                  )}
                </span>
              )}
              <span className={`usage-chip-percent level-${top?.level ?? "ok"}`}>
                {r.loggedIn === false ? "Sign in" : top ? percentText(top.percent) : "–"}
              </span>
              {count > 0 && (
                <span className="usage-chip-resets" aria-label={`${count} ${count === 1 ? "reset" : "resets"}`}>
                  ↻ {count}
                  {dot && <span className="usage-dot" aria-hidden="true" />}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {!!hostStatus?.length && (
        <div className="usage-hosts" aria-label="Host status">
          {hostStatus}
        </div>
      )}
      {row && (
        <UsageCard
          key={row.key}
          row={row}
          anchor={anchor}
          now={now}
          resets={resets.get(row.key)!}
          soonest={soonest}
          where={target(row, sources)}
          onClose={() => setOpen(undefined)}
          onManage={() => {
            setOpen(undefined);
            onManage(row.host);
          }}
          onManageAccounts={() => {
            setOpen(undefined);
            onManageAccounts();
          }}
          onRefresh={onRefresh}
          onReset={onReset}
        />
      )}
    </footer>
  );
}
