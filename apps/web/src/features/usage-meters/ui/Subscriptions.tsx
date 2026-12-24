import { useEffect, useState } from "react";
import { formatReset, noLimitsNote, percentText, resetGroups, resetText } from "@/entities/engine";
import { day, type Row, resetWord, type SubscriptionSource, subscriptionRows } from "../lib/rows";
import { useNow } from "../model/useNow";
import { Bar } from "./Bar";

function HeldResets({ row, now }: { row: Row; now: number }) {
  const { groups } = resetGroups(row.engine, row.usage, now);
  if (!groups.length) return null;
  const kinds = groups.map((g) => `${g.count} ${resetWord(g.name)}${g.count === 1 ? "" : "s"}`).join(" · ");
  const first = groups
    .map((g) => g.expiresAt)
    .filter((x): x is number => x != null)
    .sort((a, b) => a - b)[0];
  const count = groups.reduce((n, g) => n + g.count, 0);
  const expiry = first == null ? "" : `${count === 1 ? "Expires" : "First expires"} ${day.format(first)} · ${formatReset(first, now).replace(/^resets /, "")}`;
  return (
    <div className="usage-full-resets">
      <span>{kinds} available</span>
      {expiry && <span className="muted">{expiry}</span>}
    </div>
  );
}

function RemoveAccount({ label, onRemove }: { label: string; onRemove(): void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className="btn-text account-remove"
      aria-label={`Remove ${label}`}
      title="Deletes the account's login on this host"
      onClick={(e) => {
        if (armed && e.detail >= 2) return;
        setArmed(!armed);
        if (armed) onRemove();
      }}
    >
      {armed ? "Click again to remove" : "Remove"}
    </button>
  );
}

type Props = { sources: SubscriptionSource[]; onManage(host?: string): void; onRemove?(host: string, account: string): void };

export function Subscriptions({ sources, onManage, onRemove }: Props) {
  const now = useNow();
  const rows = subscriptionRows(sources, now);
  return (
    <div className="subscriptions">
      <div className="subscription-columns muted small" aria-hidden="true">
        <span>Account</span>
        <span>Reported limits</span>
      </div>
      {rows.map((r) => (
        <section className="subscription-row" key={r.key} aria-label={r.name}>
          <div className="subscription-identity">
            <strong>{r.name}</strong>
            {r.identity && <p className="muted small">{r.identity}</p>}
            <div className="subscription-hosts">
              {r.hosts.map((s) => (
                <span key={s.host} className="account-host-badge">
                  {s.name ?? s.host}
                </span>
              ))}
            </div>
            {onRemove && r.account !== null && (
              <div className="subscription-remove">
                {r.hosts.map((s) => {
                  const added = s.accounts.find((a) => a.engine === r.engine && a.name.toLowerCase() === r.account!.toLowerCase());
                  if (!added) return null;
                  const label = r.hosts.length > 1 ? `${r.name} on ${s.name ?? s.host}` : r.name;
                  return <RemoveAccount key={s.host} label={label} onRemove={() => onRemove(s.host, added.id)} />;
                })}
              </div>
            )}
          </div>
          {r.loggedIn === false ? (
            <p className="muted small">
              Sign in to see usage.{" "}
              <button type="button" className="btn-text usage-link" aria-label={`Sign in — ${r.name}`} onClick={() => onManage(r.host)}>
                Sign in
              </button>
            </p>
          ) : r.meters.length ? (
            <div className="subscription-meters">
              {r.meters.map((m) => (
                <div key={m.key} className={`subscription-meter level-${m.level}`}>
                  <span className="muted small">{m.label}</span>
                  <strong className="usage-percent">{percentText(m.percent)} used</strong>
                  <Bar meter={m} />
                  <span className="muted small usage-reset">{resetText(m.resetsAt, now)}</span>
                </div>
              ))}
              <HeldResets row={r} now={now} />
            </div>
          ) : (
            <p className="muted small">No limits reported yet</p>
          )}
        </section>
      ))}
      {!rows.length && (
        <div className="focused-empty">
          <strong>No subscription limits reported yet</strong>
          <p className="muted">Usage appears here when an account reports its plan limits.</p>
        </div>
      )}
      <p className="muted small subscription-note">One limit per account, shared across its hosts. {noLimitsNote()}</p>
      <button type="button" className="btn-text" onClick={() => onManage()}>
        Manage engine logins →
      </button>
    </div>
  );
}
