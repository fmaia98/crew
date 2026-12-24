import { useRef, useState } from "react";
import { accountChoices, accountName, DEFAULT_ACCOUNT, ENGINE_NAME, pickerEngines } from "@/entities/engine";
import { stateText } from "@/entities/host";
import { accountsOn, hostName, modelsOn, type State } from "@/entities/yard";
import type { Engine } from "@/shared/api";
import { AnchoredPopover, CHEVRON_DOWN, Icon } from "@/shared/ui";

export function AccountPicker({
  state,
  host,
  engine,
  account,
  engines,
  onPick,
  onManage,
}: {
  state: State;
  host: string;
  engine: Engine;
  account: string;
  engines?: Engine[];
  onPick?(engine: Engine, account: string): void;
  onManage(): void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const accounts = accountsOn(state, host);
  const name = accountName(accounts, engine, account);
  const states = state.engines[host];
  const login = (e: Engine, id: string) => (id === DEFAULT_ACCOUNT ? states?.[e] : states?.accounts?.[id]);
  const current = login(engine, account);
  return (
    <div className="picker account-picker">
      <button
        type="button"
        ref={anchor}
        className="btn-quiet account-trigger"
        aria-label={`Account: ${ENGINE_NAME[engine]}, ${name}`}
        title={`${ENGINE_NAME[engine]} · ${name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="account-avatar" aria-hidden="true">
          {name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word[0]?.toUpperCase())
            .join("")}
        </span>
        <span className="account-trigger-name">
          {ENGINE_NAME[engine]} · {name}
        </span>
        <Icon d={CHEVRON_DOWN} size={12} />
      </button>
      {open && (
        <AnchoredPopover anchor={anchor} label="Engine account identity" onClose={() => setOpen(false)}>
          <div className="popover-heading">
            <strong>{onPick ? "Choose an account" : "This session runs as"}</strong>
            <button type="button" className="btn-icon" aria-label="Close account picker" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          {onPick ? (
            <div role="menu" aria-label="Engine accounts">
              {(engines ?? pickerEngines(modelsOn(state, host), engine)).flatMap((e) =>
                accountChoices(accounts, e).map((a) => (
                  <button
                    type="button"
                    key={`${e}:${a.id}`}
                    className="btn-quiet account-option"
                    role="menuitemradio"
                    aria-checked={e === engine && a.id === account}
                    disabled={!modelsOn(state, host)[e]?.length}
                    onClick={() => {
                      onPick(e, a.id);
                      setOpen(false);
                    }}
                  >
                    <span>
                      <strong>
                        {ENGINE_NAME[e]} · {a.name}
                      </strong>
                      <small>{login(e, a.id)?.account || (login(e, a.id) ? stateText(login(e, a.id)!) : "Checking login…")}</small>
                    </span>
                    {e === engine && a.id === account && <span aria-hidden="true">✓</span>}
                  </button>
                )),
              )}
            </div>
          ) : (
            <div className="account-detail">
              <strong>
                {ENGINE_NAME[engine]} · {name}
              </strong>
              <p className="muted">{current?.account || (current ? stateText(current) : "Login status unavailable")}</p>
              <span className="account-host-badge">{hostName(state, host)}</span>
            </div>
          )}
          <div className="popover-footer">
            <span className="muted small">{onPick ? hostName(state, host) : "Fixed for this session"}</span>
            <button
              type="button"
              className="btn-text"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              {onPick ? "Manage accounts →" : "New session →"}
            </button>
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}
