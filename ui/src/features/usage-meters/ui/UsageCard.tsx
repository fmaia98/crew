import { type RefObject, useEffect, useState } from "react";
import { EngineIcon, percentText, type ResetGroup, type resetGroups, resetText } from "@/entities/engine";
import type { Engine } from "@/shared/api";
import { AnchoredPopover, Icon } from "@/shared/ui";
import { day, type ResetAnswer, type Row, resetWord, timeOfDay } from "../lib/rows";
import { Bar } from "./Bar";

const REFRESH = "M19.8 12a7.8 7.8 0 1 1-2.4-5.7M19.8 3.9v4.8H15";

function outcomeText(outcome: string | undefined): string {
  switch (outcome) {
    case "already_used":
      return "This reset was already used.";
    case "not_limited":
      return "This reset can be used only once you reach a limit it refills.";
    case "cooldown":
      return "A reset was used a moment ago. Try again in a minute.";
    case "nothingToReset":
      return "Nothing to refill yet.";
    case "noCredit":
      return "No resets left.";
    default:
      return "This reset can’t be used right now. Nothing was spent.";
  }
}

const shortWhen = (at: number | null, now: number) =>
  at == null ? "" : new Date(at).toDateString() === new Date(now).toDateString() ? timeOfDay.format(at) : day.format(at);

export function UsageCard({
  row,
  anchor,
  now,
  resets,
  soonest,
  where,
  onClose,
  onManage,
  onManageAccounts,
  onRefresh,
  onReset,
}: {
  row: Row;
  anchor: RefObject<HTMLButtonElement | null>;
  now: number;
  resets: ReturnType<typeof resetGroups>;
  soonest?: ResetGroup;
  where: { host: string; account: string } | null;
  onClose(): void;
  onManage(): void;
  onManageAccounts(): void;
  onRefresh(host: string, engine: Engine, account: string): Promise<{ error?: string }>;
  onReset(host: string, engine: Engine, account: string, id: string | null): Promise<ResetAnswer>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState("");
  const [confirm, setConfirm] = useState<string>();
  const [spending, setSpending] = useState(false);
  const [done, setDone] = useState<string>();
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(undefined), 3000);
    return () => clearTimeout(t);
  }, [done]);
  const signedOut = row.loggedIn === false;
  const refresh = async () => {
    if (!where || refreshing) return;
    setRefreshing(true);
    setFailure("");
    const r = await onRefresh(where.host, row.engine, where.account);
    setFailure(r.error ? `Couldn’t refresh: ${r.error}` : "");
    setRefreshing(false);
  };
  const spend = async (g: ResetGroup) => {
    if (!where || spending) return;
    setSpending(true);
    setFailure("");
    const r = await onReset(where.host, row.engine, where.account, g.id);
    setSpending(false);
    setConfirm(undefined);
    if (r.error) setFailure(`Couldn’t use the reset: ${r.error}`);
    else if (r.outcome === "reset" || r.outcome === "alreadyRedeemed") setDone(g.key);
    else setFailure(outcomeText(r.outcome));
  };
  return (
    <AnchoredPopover anchor={anchor} label={row.name} variant="usage-popover" onClose={onClose} onEscape={confirm ? () => setConfirm(undefined) : undefined}>
      <div className="usage-card-head">
        <EngineIcon engine={row.engine} size={16} />
        <strong>{row.name}</strong>
        {row.identity && !signedOut && <span className="muted usage-card-who">{row.identity}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="btn-icon"
          aria-label="Refresh usage"
          title="Refresh usage"
          disabled={!where || signedOut || refreshing}
          onClick={refresh}
        >
          <span className={refreshing ? "usage-refreshing" : undefined}>
            <Icon d={REFRESH} size={14} width={2.4} />
          </span>
        </button>
      </div>
      {failure && (
        <p className="usage-card-error" role="alert">
          {failure}
        </p>
      )}
      {signedOut ? (
        <div className="usage-card-note">
          <span>Sign in to see usage.</span>
          <button type="button" className="btn-text usage-link" onClick={onManage}>
            Sign in
          </button>
        </div>
      ) : row.meters.length ? (
        <div className="usage-card-limits" aria-busy={refreshing}>
          {row.meters.map((m) => (
            <div key={m.key} className={`usage-card-limit level-${m.level}`}>
              <span className="usage-card-label" title={resetText(m.resetsAt, now)}>
                {m.label}
              </span>
              <Bar meter={m} />
              <span className="usage-percent">{percentText(m.percent)}</span>
              <span className="muted usage-reset">{shortWhen(m.resetsAt, now)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted usage-card-note">{row.engine === "opencode" ? "No OpenCode Go limits reported yet." : "No limits reported yet."}</p>
      )}
      {(resets.groups.length > 0 || done) && (
        <div className="usage-card-resets">
          {done && (
            <p className="usage-card-done" role="status">
              Reset used · limits refilled
            </p>
          )}
          {resets.groups.map((g) => {
            const label = `${g.name}${g.count > 1 ? ` ×${g.count}` : ""}`;
            const until = g.expiresAt == null ? "" : `use by ${day.format(g.expiresAt)}`;
            if (confirm === g.key) {
              const drops = row.meters.filter((m) => g.clears.includes(m.key)).map((m) => `${m.label} ${percentText(m.percent)} → 0`);
              const which = g.expiresAt == null ? "" : g.count > 1 ? `spends the one ending ${day.format(g.expiresAt)}` : `use by ${day.format(g.expiresAt)}`;
              return (
                <div key={g.key} className="usage-card-confirm" role="group" aria-label={`Use a ${resetWord(g.name)}`}>
                  <span>
                    Use a {resetWord(g.name)} on {row.name}?
                  </span>
                  <span className="muted">{[...drops, which].filter(Boolean).join(" · ")}</span>
                  <div className="usage-card-actions">
                    <button type="button" className="btn-quiet" disabled={spending} onClick={() => setConfirm(undefined)}>
                      Cancel
                    </button>
                    <button type="button" className="btn-primary" disabled={spending} onClick={() => spend(g)}>
                      {spending ? "Using…" : "Use reset"}
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <div key={g.key} className="usage-card-reset">
                <span aria-hidden="true">↻</span>
                <span className="usage-card-reset-name">{label}</span>
                {until && <span className="muted">· {until}</span>}
                {g === soonest && <span className="usage-dot" title="Expires first" />}
                <span className="spacer" />
                <button
                  type="button"
                  className="btn-quiet usage-card-use"
                  aria-label={`Use ${resetWord(g.name)}`}
                  disabled={!where || !!confirm || spending}
                  onClick={() => {
                    setFailure("");
                    setConfirm(g.key);
                  }}
                >
                  Use
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="usage-card-foot">
        <span className="muted">{resets.spent ? `${resets.spent} used` : ""}</span>
        <button type="button" className="btn-text usage-link" onClick={onManageAccounts}>
          Manage accounts
        </button>
      </div>
    </AnchoredPopover>
  );
}
