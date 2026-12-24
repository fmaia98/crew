import { useEffect, useMemo, useState } from "react";
import { PERMISSIONS } from "@/entities/engine";
import { matchingMembers } from "@/entities/slack";
import type { Actions } from "@/entities/yard";
import type { Agent, SlackAgentApp, SlackAppMember } from "@/shared/api";

function useSlackMembers(actions: Actions, agentId: string, started: boolean) {
  const [people, setPeople] = useState<SlackAppMember[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    if (!started) return;
    let live = true;
    const load = async () => {
      let cursor = "";
      const seen = new Set<string>();
      const directory = new Map<string, SlackAppMember>();
      do {
        const page = await actions.slackAppPeople(agentId, cursor);
        if (!live) return;
        if (page.error || !page.people || seen.has(page.nextCursor)) return setStatus("error");
        seen.add(page.nextCursor);
        for (const person of page.people) directory.set(person.id, person);
        setPeople([...directory.values()]);
        cursor = page.nextCursor;
      } while (cursor);
      setStatus("ready");
    };
    void load();
    return () => {
      live = false;
    };
  }, [actions, agentId, started]);
  return { people, status };
}

export function SlackAccess({ agent, app, actions }: { agent: Agent; app: SlackAgentApp; actions: Actions }) {
  const [member, setMember] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const [byId, setById] = useState(false);
  const [started, setStarted] = useState(false);
  const { people, status } = useSlackMembers(actions, agent.id, started);
  const matches = useMemo(() => (byId ? [] : matchingMembers(people, member)), [byId, people, member]);
  if (!app.allowed) return <p className="small muted">Update this mate’s host to manage individual Slack permissions.</p>;
  const save = async (user: string, permission?: string) => {
    setRemoving("");
    setBusy(true);
    setError("");
    const result = await actions.slackApp(permission ? "slack.app.allow" : "slack.app.disallow", { agentId: agent.id, user, permission });
    setBusy(false);
    if (result.error) setError(result.error);
    return !result.error;
  };
  const level = PERMISSIONS.find((p) => p.id === agent.permission)?.label;
  return (
    <section className="slack-access" aria-label="Slack access">
      <strong>Who can use {agent.name}</strong>
      <p className="small muted">
        {app.ownerName || "The installer"} keeps this mate’s permissions ({level}). Each teammate gets the lower of their setting and the mate’s. Others need
        approval for tools.
      </p>
      {app.allowed.map((person) => (
        <div className="row" key={person.id}>
          <span className="slack-member">
            <strong>{person.name}</strong>
            <span className="small muted">{[person.name !== person.id && person.id, person.inherited && "Global"].filter(Boolean).join(" · ")}</span>
          </span>
          <select
            className="btn btn-small"
            aria-label={`Permission for ${person.id}`}
            disabled={busy}
            value={person.permission}
            onChange={(e) => void save(person.id, e.target.value)}
          >
            {PERMISSIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`btn-text btn-small ${removing === person.id ? "bad" : ""}`}
            disabled={busy}
            aria-label={removing === person.id ? `Confirm removing ${person.name}` : `Remove ${person.name}`}
            onBlur={() => setRemoving("")}
            onClick={(e) => {
              if (removing !== person.id) setRemoving(person.id);
              else if (e.detail < 2) void save(person.id);
            }}
          >
            {removing === person.id ? "Confirm" : "Remove"}
          </button>
        </div>
      ))}
      {app.allowed.some((p) => p.permission === "full") && (
        <p className="small muted">Full access can run commands with this mate’s credentials without asking.</p>
      )}
      <form
        className="slack-token"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!byId) return;
          const id = member.trim().toUpperCase();
          if (!/^[UW][A-Z0-9]{2,19}$/.test(id)) return setError("Paste a Slack member ID from the person’s Slack profile.");
          if (app.allowed?.some((p) => p.id === id)) return setError("Already listed. Change their permission above.");
          if (id && (await save(id, "plan"))) setMember("");
        }}
      >
        <div className="row">
          <label className="small" htmlFor="slack-member">
            {byId ? "Slack member ID" : "Search Slack members"}
          </label>
          <span className="spacer" />
          <button
            className="btn-text note-link"
            type="button"
            disabled={busy}
            onClick={() => {
              setById(!byId);
              setMember("");
              setError("");
            }}
          >
            {byId ? "Search by name" : "Use member ID"}
          </button>
        </div>
        <div className="login-code">
          <input
            id="slack-member"
            type={byId ? "text" : "search"}
            placeholder={byId ? "U0123ABCD" : "Name or @handle"}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            value={member}
            onChange={(e) => {
              if (!byId) setStarted(true);
              setMember(e.target.value);
              setError("");
            }}
          />
          {byId && (
            <button className="btn-primary" type="submit" disabled={busy || !member.trim()}>
              {busy ? "Saving…" : "Add read-only"}
            </button>
          )}
        </div>
        {!byId && member.trim() && (
          <div className="slack-matches" aria-live="polite">
            {matches.slice(0, 8).map((person) => (
              <div className="row" key={person.id}>
                <span className="slack-member" id={`member-${person.id}`}>
                  <strong>{person.name}</strong>
                  <span className="small muted">
                    {[person.realName !== person.name && person.realName, person.handle && `@${person.handle}`, person.id].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {app.allowed?.some((p) => p.id === person.id) ? (
                  <span className="small muted">Already added</span>
                ) : (
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={busy}
                    aria-describedby={`member-${person.id}`}
                    onClick={async () => {
                      if (await save(person.id, "plan")) setMember("");
                    }}
                  >
                    Add read-only
                  </button>
                )}
              </div>
            ))}
            {status === "loading" && <span className="small muted">Searching Slack…</span>}
            {status === "error" && <span className="small muted">Couldn’t load all members. Use a member ID instead.</span>}
            {status === "ready" && !matches.length && <span className="small muted">No matching members.</span>}
            {matches.length > 8 && <span className="small muted">Showing 8 of {matches.length}. Type more to narrow the list.</span>}
          </div>
        )}
      </form>
      {error && (
        <p className="small automation-reason" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
