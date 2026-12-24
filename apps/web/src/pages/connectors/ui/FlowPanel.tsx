import { accountKey, accountText, shortError } from "@/entities/connector";
import { hostName, mcpAuthKey } from "@/entities/yard";
import { SignIn } from "@/features/connect-service";
import { Icon } from "@/shared/ui";
import type { FlowProps } from "../model/flow";
import { AccountMark } from "./AccountMarks";

const CHECK = "M5 12.5l4.5 4.5L19 7.5";

export function FlowPanel({ flow, state, actions, host, onPick, onContinue, onSkip, onClose, onRetry }: FlowProps) {
  if (!flow) return null;
  if (flow.phase === "pick") {
    const left = flow.targets.filter((t) => !flow.skipped.includes(accountKey(t.account)));
    return (
      <div className="cx-pick">
        <span className="muted small">Connect for</span>
        {flow.targets.map((t) => (
          <label key={accountKey(t.account)} className="check">
            <input type="checkbox" checked={!flow.skipped.includes(accountKey(t.account))} onChange={() => onPick(accountKey(t.account))} />
            <AccountMark account={t.account} size={13} />
            <span>{accountText(t.account)}</span>
          </label>
        ))}
        <div className="cx-flow-actions">
          <button type="button" className="btn-text btn-small" onClick={onClose}>
            Cancel
          </button>
          <span className="spacer" />
          <button type="button" className="btn-primary btn-small" disabled={!left.length} onClick={onContinue}>
            Continue
          </button>
        </div>
      </div>
    );
  }
  if (flow.phase === "done") {
    return (
      <div className="cx-flow cx-flow-done" role="status">
        <Icon d={CHECK} size={13} />
        <span>Connected. Running sessions have it now.</span>
        <button type="button" className="btn-text btn-small" onClick={onClose}>
          Dismiss
        </button>
      </div>
    );
  }
  const t = flow.targets[flow.at];
  const key = mcpAuthKey(host, t.account.engine, t.account.account, t.server);
  const change = state.mcpChange[key];
  const auth = state.mcpAuth[key];
  const many = flow.targets.length > 1;
  const who = many ? (
    <span className="muted small cx-flow-who">
      {accountText(t.account)} · {flow.at + 1} of {flow.targets.length}
    </span>
  ) : null;
  const failed = change?.state === "failed" ? change.error : auth?.state === "failed" ? (auth.error ?? "The sign-in failed.") : null;
  if (failed) {
    return (
      <div className="cx-flow" role="alert">
        {who}
        <span className="bad">{shortError(failed)}</span>
        <div className="cx-flow-actions">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              actions.mcpAuthClear(host, t.account.engine, t.account.account, t.server);
              actions.mcpChangeClear(host, t.account.engine, t.account.account, t.server);
              onRetry();
            }}
          >
            Try again
          </button>
          {many && flow.at + 1 < flow.targets.length && (
            <button type="button" className="btn-text btn-small" onClick={onSkip}>
              Skip this account
            </button>
          )}
          <button type="button" className="btn-text btn-small" onClick={onClose}>
            Dismiss
          </button>
        </div>
      </div>
    );
  }
  if (!auth || auth.state === "starting" || flow.step === "add") {
    return (
      <div className="cx-flow muted" role="status">
        {who}
        <span className="cx-spin-line">
          <span className="cx-spin" aria-hidden="true" />
          {flow.step === "add" ? `Adding ${flow.service.name}…` : "Getting the sign-in page…"}
        </span>
      </div>
    );
  }
  if (auth.state === "sending")
    return (
      <div className="cx-flow muted" role="status">
        {who}
        <span className="cx-spin-line">
          <span className="cx-spin" aria-hidden="true" />
          Finishing the sign-in…
        </span>
      </div>
    );
  return (
    <div className="cx-flow">
      {who}
      <SignIn
        auth={auth}
        name={flow.service.name}
        host={host}
        hostLabel={hostName(state, host)}
        onPaste={(url) => actions.mcpCallback(host, t.account.engine, t.account.account, t.server, url)}
        onClose={onClose}
      />
    </div>
  );
}
