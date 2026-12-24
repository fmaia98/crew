import { useEffect, useId, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { HostEntry } from "@/shared/api";
import { HOST_NAME_LIMIT, nameFromDestination } from "../lib/addHost";

export function AddHost(props: { actions: Actions; hosts: HostEntry[]; errorCount: number; connected: boolean; onDone(): void }) {
  const { actions, hosts, errorCount, connected, onDone } = props;
  const [destination, setDestination] = useState("");
  const [name, setName] = useState("");
  const [port, setPort] = useState("47717");
  const [more, setMore] = useState(false);
  const [direct, setDirect] = useState(false);
  const [url, setUrl] = useState("");
  const [sent, setSent] = useState<string[] | null>(null);
  useEffect(() => setSent(null), [errorCount, connected]);
  useEffect(() => {
    if (sent && hosts.some((h) => !sent.includes(h.id))) onDone();
  }, [sent, hosts]);
  const finalName = (name.trim() || (direct ? "" : nameFromDestination(destination))).trim();
  const tooLong = Array.from(finalName).length > HOST_NAME_LIMIT;
  useEffect(() => {
    if (tooLong) setMore(true);
  }, [tooLong]);
  const nameNote = useId();
  const ready = finalName && !tooLong && (direct ? url.trim() : destination.trim());
  const submit = () => {
    if (!ready || sent) return;
    actions.addHost(
      direct
        ? { name: finalName, kind: "direct", url: url.trim() }
        : { name: finalName, kind: "ssh", destination: destination.trim(), remotePort: Number(port) || 47717 },
    );
    setSent(hosts.map((h) => h.id));
  };
  return (
    <section className="host-card add-host" aria-label="Add host">
      <h2>Add a host</h2>
      <div className="muted small">
        Run sessions on another machine you can <code>ssh</code> into without a password. If Crew isn't there yet, you can install it from here next.
      </div>
      {!direct && (
        <input
          className="field"
          autoFocus
          type="text"
          placeholder="user@machine"
          aria-label="SSH destination"
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          spellCheck={false}
        />
      )}
      {more && (
        <div className="form-grid">
          <label htmlFor="host-name">Name</label>
          <input
            id="host-name"
            type="text"
            placeholder={nameFromDestination(destination) || "devbox"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={tooLong || undefined}
            aria-describedby={tooLong ? nameNote : undefined}
            spellCheck={false}
          />
          {tooLong && (
            <>
              <span />
              <span id={nameNote} className="bad small">
                {name.trim() ? "" : "The name from the destination is too long. "}Use {HOST_NAME_LIMIT} characters or fewer.
              </span>
            </>
          )}
          {direct ? (
            <>
              <label htmlFor="host-url">URL</label>
              <input id="host-url" type="text" placeholder="ws://127.0.0.1:47726/ws" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
            </>
          ) : (
            <>
              <label htmlFor="host-port">Remote port</label>
              <input id="host-port" type="text" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
            </>
          )}
          <span />
          <label className="check small">
            <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
            Direct WebSocket URL, for testing
          </label>
        </div>
      )}
      <div className="row add-host-actions">
        <button type="button" className="btn-primary" disabled={!ready || !!sent} onClick={submit}>
          Add {finalName || "host"}
        </button>
        <button type="button" className="btn-text" onClick={onDone}>
          Cancel
        </button>
        <span className="spacer" />
        {!more && (
          <button type="button" className="btn-text" onClick={() => setMore(true)}>
            Options
          </button>
        )}
      </div>
    </section>
  );
}
