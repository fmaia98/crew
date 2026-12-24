import { useState } from "react";
import { hiddenFromSidebar } from "@/entities/automation";
import { accountName, accountOf, ENGINE_NAME } from "@/entities/engine";
import { type Actions, accountsOn, hostName, type State } from "@/entities/yard";
import { hostOf } from "@/shared/api";
import { Icon, MenuButton, PLUS } from "@/shared/ui";
import { SessionRows } from "@/widgets/session-list";

export function SessionsPage({ state, actions }: { state: State; actions: Actions }) {
  const [filter, setFilter] = useState<"active" | "all" | "archived">("active");
  const [query, setQuery] = useState("");
  const sessions = Object.values(state.sessions)
    .filter((s) => !hiddenFromSidebar(s))
    .filter((s) => (filter === "archived" ? s.archived : filter === "all" || !s.archived))
    .filter((s) =>
      `${s.title} ${s.cwd} ${ENGINE_NAME[s.engine]} ${accountName(accountsOn(state, hostOf(s)), s.engine, accountOf(s))} ${hostName(state, hostOf(s))}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="hosts">
      <header className="bar">
        <MenuButton />
        <h1>Sessions</h1>
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => actions.go({ page: "new" })}>
          <Icon d={PLUS} />
          New session
        </button>
      </header>
      <div className="scroll">
        <div className="focused-page">
          <div className="sessions-toolbar">
            <div className="focused-tabs" role="group" aria-label="Session visibility">
              {(
                [
                  ["active", "Active"],
                  ["all", "All sessions"],
                  ["archived", "Archived"],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  className={`tab ${filter === key ? "active" : ""}`}
                  key={key}
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <input className="field" aria-label="Search sessions" placeholder="Search sessions" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <SessionRows state={state} actions={actions} sessions={sessions} showHost search={{ query, clear: () => setQuery("") }} />
        </div>
      </div>
    </div>
  );
}
