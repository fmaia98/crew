import { useRef, useState } from "react";
import { EngineIcon } from "@/entities/engine";
import type { Actions, State } from "@/entities/yard";
import { hostOf, type SessionMeta } from "@/shared/api";
import { AnchoredPopover, Icon } from "@/shared/ui";
import { accountFacts } from "../lib/accountFacts";
import type { Accounts } from "../model/useDesignAccounts";

const repoName = (meta: SessionMeta) => (meta.repo || meta.cwd).replace(/\/+$/, "").split("/").pop() || meta.cwd;

export function AccountList({
  accounts,
  meta,
  state,
  actions,
  onPick,
}: {
  accounts: Accounts;
  meta: SessionMeta;
  state: State;
  actions: Actions;
  onPick?(): void;
}) {
  const host = hostOf(meta);
  const now = Date.now();
  return (
    <div className="design-accounts" role="radiogroup" aria-label="Design account">
      {(accounts.rows ?? []).map((a) => {
        const f = accountFacts(a.account, state.engines[host], state.usage[host] ?? {}, now);
        const off = a.available === false || f.loggedOut;
        return (
          <label key={a.account} className={`design-account ${off ? "off" : ""}`}>
            <input
              type="radio"
              name={`design-account-${meta.id}`}
              value={a.account}
              checked={accounts.account === a.account}
              disabled={off}
              onChange={() => {
                accounts.setAccount(a.account);
                onPick?.();
              }}
            />
            <span className="design-account-main">
              <span className="design-account-top">
                <span className="design-account-name">{a.name}</span>
                {f.login && (
                  <span className="muted small mono design-login" title={f.login}>
                    {f.login}
                  </span>
                )}
                {f.plan && <span className="design-plan small">{f.plan}</span>}
              </span>
              {f.meters.length > 0 && !f.loggedOut && (
                <span className="design-meters small">
                  {f.meters.map((m) => (
                    <span key={m.label} className="design-meter">
                      <span className="muted">{m.label}</span>
                      <span className={`design-bar ${m.level}`} aria-hidden="true">
                        <span style={{ width: `${m.left}%` }} />
                      </span>
                      <span>{m.left}% left</span>
                    </span>
                  ))}
                </span>
              )}
              {f.loggedOut ? (
                <span className="bad small">
                  Not logged in ·{" "}
                  <button type="button" className="btn-text btn-small design-relogin" onClick={() => actions.go({ page: "hosts", tab: "engines" })}>
                    Log in
                  </button>
                </span>
              ) : a.available === false ? (
                <span className="muted small">Can't make Claude Design projects</span>
              ) : a.available === true ? (
                <span className="design-ok small">Design available</span>
              ) : (
                <span className="muted small">Checking whether it can design…</span>
              )}
              {f.low && !off && <span className="design-low small">{f.low}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function RememberBox({ accounts, meta }: { accounts: Accounts; meta: SessionMeta }) {
  return (
    <label className="design-remember small">
      <input type="checkbox" checked={accounts.remember} onChange={(e) => accounts.setRemember(e.target.checked)} />
      Remember for {repoName(meta)}
    </label>
  );
}

export const ORG_NOTE = "The project lives in this account's claude.ai. Teammates in its organization may see it.";

export function AccountPicker({ accounts, meta, state, actions }: { accounts: Accounts; meta: SessionMeta; state: State; actions: Actions }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const row = accounts.rows?.find((a) => a.account === accounts.account);
  const plan = row ? accountFacts(row.account, state.engines[hostOf(meta)], {}, 0).plan : null;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="btn select-trigger design-pick"
        aria-label="Design account"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <EngineIcon engine="claude" size={14} />
        <span>{row ? `${row.name}${plan ? ` · ${plan}` : ""}` : "Pick an account"}</span>
        <Icon d="m6 9 6 6 6-6" size={12} />
      </button>
      {open && (
        <AnchoredPopover anchor={anchor} label="Design account" variant="select-panel design-pop" onClose={() => setOpen(false)}>
          <div className="design-pop-head">
            <strong>Design account</strong>
            {accounts.last && <span className="muted small">Last used for design in {repoName(meta)}</span>}
          </div>
          <AccountList accounts={accounts} meta={meta} state={state} actions={actions} onPick={() => setOpen(false)} />
          <p className="muted small design-pop-note">{ORG_NOTE}</p>
          <RememberBox accounts={accounts} meta={meta} />
        </AnchoredPopover>
      )}
    </>
  );
}
