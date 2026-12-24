import { useEffect, useRef, useState } from "react";
import { addsProviders, ENGINE_INSTALL, ENGINE_LABEL, ENGINES, EngineIcon } from "@/entities/engine";
import { stateText } from "@/entities/host";
import type { AccountEntry, Engine, EngineState, EngineStates } from "@/shared/api";
import { Icon, PLUS } from "@/shared/ui";
import type { AccountActions } from "../model/accountActions";

export function Engines(props: {
  engines: EngineStates;
  accounts: AccountEntry[];
  accountActions?: AccountActions;
  errorCount: number;
  connected: boolean;
  onLogin?(engine: Engine): void;
}) {
  const { engines, accounts, accountActions, errorCount, connected, onLogin } = props;
  const [adding, setAdding] = useState<Engine | null>(null);
  return (
    <div className="engines">
      {ENGINES.map((engine) => {
        const st = engines[engine];
        if (!st) return null;
        const ready = st.installed && st.loggedIn === true;
        return (
          <div key={engine} className="engine-block">
            <div className="engine-row">
              <span className="engine-mark">
                <EngineIcon engine={engine} size={18} />
                <span className={`dot ${ready ? "host-dot-ok" : "host-dot-busy"}`} aria-hidden="true" />
              </span>
              <strong>{ENGINE_LABEL[engine]}</strong>
              <span className="muted small">{stateText(st)}</span>
              {!st.installed ? (
                <code className="engine-cmd">{ENGINE_INSTALL[engine]}</code>
              ) : (
                <span className="engine-actions">
                  {(st.loggedIn !== true || addsProviders(engine)) && onLogin && (
                    <button type="button" className="btn engine-login" onClick={() => onLogin(engine)}>
                      {addsProviders(engine) && st.loggedIn === true ? "Add provider" : "Log in"}
                    </button>
                  )}
                  {accountActions && adding !== engine && (
                    <button type="button" className="btn-text engine-add" aria-label={`Add ${ENGINE_LABEL[engine]} account`} onClick={() => setAdding(engine)}>
                      <Icon d={PLUS} size={12} />
                      Add account
                    </button>
                  )}
                </span>
              )}
            </div>
            {accounts
              .filter((a) => a.engine === engine)
              .map((a) => (
                <AccountRow
                  key={a.id}
                  account={a}
                  state={engines.accounts?.[a.id]}
                  onLogin={accountActions ? () => accountActions.login(engine, a.id) : undefined}
                  onRemove={accountActions ? () => accountActions.remove(a.id) : undefined}
                />
              ))}
            {adding === engine && accountActions && (
              <AddAccount
                engine={engine}
                accountIds={accounts.map((a) => a.id)}
                errorCount={errorCount}
                connected={connected}
                onAdd={(name) => accountActions.add(engine, name)}
                onDone={() => setAdding(null)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function AccountRow({ account, state: st, onLogin, onRemove }: { account: AccountEntry; state?: EngineState; onLogin?(): void; onRemove?(): void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  const ready = st?.installed && st.loggedIn === true;
  return (
    <div className="account-row">
      <span className={`dot ${ready ? "host-dot-ok" : "host-dot-busy"}`} aria-hidden="true" />
      <span className="account-name">{account.name}</span>
      <span className="muted small">{st ? stateText(st) : "checking…"}</span>
      <span className="account-actions">
        {st?.installed && (st.loggedIn !== true || addsProviders(account.engine)) && onLogin && (
          <button type="button" className="btn engine-login" aria-label={`Log in ${account.name}`} onClick={onLogin}>
            {addsProviders(account.engine) && st.loggedIn === true ? "Add provider" : "Log in"}
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="btn-text account-remove"
            aria-label={`Remove ${account.name}`}
            title="Deletes the account's login on this host"
            onClick={(e) => {
              if (armed && e.detail >= 2) return;
              setArmed(!armed);
              if (armed) onRemove();
            }}
          >
            {armed ? "Click again to remove" : "Remove"}
          </button>
        )}
      </span>
    </div>
  );
}

function AddAccount(props: { engine: Engine; accountIds: string[]; errorCount: number; connected: boolean; onAdd(name: string): void; onDone(): void }) {
  const { accountIds, errorCount, connected, onAdd, onDone } = props;
  const [name, setName] = useState("");
  const [sent, setSent] = useState<string[] | null>(null);
  const errors = useRef(errorCount);
  useEffect(() => {
    if (sent && errorCount !== errors.current) setSent(null);
  }, [errorCount]);
  useEffect(() => setSent(null), [connected]);
  useEffect(() => {
    if (sent && accountIds.some((id) => !sent.includes(id))) onDone();
  }, [sent, accountIds]);
  return (
    <form
      className="account-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || sent) return;
        errors.current = errorCount;
        setSent(accountIds);
        onAdd(name.trim());
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={`Name, such as Work`}
        maxLength={40}
        spellCheck={false}
        autoComplete="off"
        aria-label="Account name"
        onKeyDown={(e) => e.key === "Escape" && onDone()}
      />
      <button className="btn-primary" type="submit" disabled={!name.trim() || !!sent}>
        Add
      </button>
      <button className="btn-text" type="button" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}
