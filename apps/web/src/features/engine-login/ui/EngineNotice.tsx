import { accountName, DEFAULT_ACCOUNT, ENGINE_INSTALL, ENGINE_LABEL } from "@/entities/engine";
import { accountsOn, hostName, type State } from "@/entities/yard";
import type { Engine } from "@/shared/api";

export function EngineNotice({
  state,
  host,
  engine,
  account = DEFAULT_ACCOUNT,
  onLogin,
}: {
  state: State;
  host: string;
  engine: Engine;
  account?: string;
  onLogin(): void;
}) {
  const st = account === DEFAULT_ACCOUNT ? state.engines[host]?.[engine] : state.engines[host]?.accounts?.[account];
  if (!st || (st.installed && st.loggedIn !== false)) return null;
  const machine = hostName(state, host);
  const which = account === DEFAULT_ACCOUNT ? ENGINE_LABEL[engine] : `${ENGINE_LABEL[engine]} (${accountName(accountsOn(state, host), engine, account)})`;
  return (
    <div className="engine-notice" role="status">
      <span className="dot host-dot-busy" aria-hidden="true" />
      {st.installed ? (
        <>
          <span className="engine-notice-text">
            {which} isn't logged in on {machine}.
          </span>
          <span className="spacer" />
          <button type="button" className="btn-primary" onClick={onLogin}>
            Log in
          </button>
        </>
      ) : (
        <span className="engine-notice-text">
          {ENGINE_LABEL[engine]} isn't installed on {machine}. Install it there with <code>{ENGINE_INSTALL[engine]}</code>.
        </span>
      )}
    </div>
  );
}
