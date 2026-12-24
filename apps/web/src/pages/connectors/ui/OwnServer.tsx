import { useState } from "react";
import { accountKey, accountText, type ConnectorAccount, newServerProblem, type Service } from "@/entities/connector";
import { useEscape } from "@/shared/lib";
import { SelectPicker } from "@/shared/ui";

export function OwnServer({
  accounts,
  taken,
  onAdd,
  onClose,
}: {
  accounts: ConnectorAccount[];
  taken: Service[];
  onAdd(name: string, url: string, account: ConnectorAccount): void;
  onClose(): void;
}) {
  useEscape(true, onClose);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [where, setWhere] = useState(accounts[0] ? accountKey(accounts[0]) : "");
  const account = accounts.find((a) => accountKey(a) === where) ?? accounts[0];
  const problem =
    name || url
      ? (newServerProblem(name.trim(), url.trim(), account?.engine === "crew") ??
        (taken.some((s) => s.entries.some((e) => accountKey(e.account) === where && e.server.name.toLowerCase() === name.trim().toLowerCase()))
          ? "That account already has a connector with this name."
          : null))
      : null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal cx-own"
        role="dialog"
        aria-modal="true"
        aria-label="Add your own server"
        onSubmit={(e) => {
          e.preventDefault();
          if (account && name.trim() && url.trim() && !problem) onAdd(name.trim(), url.trim(), account);
        }}
      >
        <div className="modal-head">
          <h2>Add your own server</h2>
        </div>
        <p className="muted">A remote MCP server that signs in with OAuth. It is added to one account’s own config, then signed in.</p>
        <input className="field" aria-label="Connector name" placeholder="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <input className="field" aria-label="Connector address" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        {accounts.length > 1 && (
          <div className="cx-own-where">
            <span className="muted small">Add it to</span>
            <SelectPicker
              label="Account for the new connector"
              value={where}
              onChange={setWhere}
              options={accounts.map((a) => ({ value: accountKey(a), label: accountText(a) }))}
            />
          </div>
        )}
        {problem && (
          <span className="muted small" role="status">
            {problem}
          </span>
        )}
        <div className="row">
          <span className="spacer" />
          <button type="button" className="btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!account || !name.trim() || !url.trim() || !!problem}>
            Add and sign in
          </button>
        </div>
      </form>
    </div>
  );
}
