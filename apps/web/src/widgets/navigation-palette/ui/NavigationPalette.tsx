import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EngineIcon } from "@/entities/engine";
import { ROW_LABEL, RowMark, type RowState } from "@/entities/session";
import { type Actions, type State, slackMe } from "@/entities/yard";
import type { SessionMeta, SlackSearchHit } from "@/shared/api";
import { Icon, THREAD_ICON } from "@/shared/ui";
import { type Attention, type NavigationEntry, navigationEntries, selectedIndex } from "../lib/navigation";

export function NavigationPalette({
  state,
  actions,
  markFor,
  attention,
  onPick,
  onClose,
}: {
  state: State;
  actions: Actions;
  markFor(session: SessionMeta): RowState;
  attention(session: SessionMeta): Attention | undefined;
  onPick(entry: NavigationEntry): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [results, setResults] = useState<{ query: string; messages: SlackSearchHit[] }>();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const connected = state.slack?.personalInbox && state.connected && slackMe(state)?.step === "ready";
  const search = query.trim();
  useEffect(() => {
    if (!connected || search.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      void actions.slackSearch(search).then((messages) => {
        if (live) setResults({ query: search, messages });
      });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search, connected, state.slackFrom]);
  const rows = navigationEntries(Object.values(state.sessions), state, query, attention, markFor);
  if (connected && search.length >= 2 && results?.query === search) {
    const slackRows = results.messages.map(
      (m): NavigationEntry => ({
        id: `slack-message-${m.team}/${m.channel}/${m.latest}`,
        title: m.preview,
        detail: [m.conversation, m.author, "Slack message"].filter(Boolean).join(" · "),
        group: "Slack",
        route: { page: "slack", team: m.team, channel: m.channel, thread: m.thread, focus: m.latest },
      }),
    );
    const index = rows.findIndex((r) => r.group === "Slack");
    rows.splice(index < 0 ? Math.min(3, rows.length) : index, 0, ...slackRows);
  }
  const pick = async (entry: NavigationEntry) => {
    if (opening) return;
    const route = entry.route;
    if (route?.page === "slack" && !state.slackInbox.some((c) => c.team === route.team && c.id === route.channel)) {
      setOpening(true);
      const reply = await actions.slackOpenThread(route.team, route.channel);
      if (!alive.current) return;
      setOpening(false);
      if (reply.error) {
        setError(reply.error);
        return;
      }
    }
    onPick(entry);
  };
  const selected = selectedIndex(rows, active);
  const optionId = (i: number) => `${listId}-${i}`;

  useLayoutEffect(() => {
    dialog.current?.querySelector("input")?.focus();
  }, []);
  useEffect(() => {
    document.getElementById(optionId(selected))?.scrollIntoView({ block: "nearest" });
  }, [selected, query]);

  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setActive(rows[(selected + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].id);
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      if (rows[selected]) void pick(rows[selected]);
    } else if (e.key === "Tab") {
      const controls = dialog.current?.querySelectorAll<HTMLElement>("input, button[aria-label=Close]");
      if (!controls?.length) return;
      const first = controls[0],
        last = controls[controls.length - 1];
      if ((e.shiftKey && document.activeElement === first) || (!e.shiftKey && document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  };

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal navigation-palette" role="dialog" aria-modal="true" aria-label="Go to session or page" onKeyDown={onKey}>
        <header className="navigation-search">
          <input
            className="menu-search"
            role="combobox"
            aria-label="Search sessions, pages and Slack"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={rows.length ? optionId(selected) : undefined}
            placeholder="Search Crew…"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(null);
            }}
          />
          <button type="button" className="btn-text" aria-label="Close" onClick={onClose}>
            <span className="navigation-esc">Esc</span>
            <span className="navigation-cancel">Cancel</span>
          </button>
        </header>
        <div id={listId} className="navigation-results" role="listbox" aria-label="Sessions and pages">
          {rows.map((entry, i) => (
            <div key={entry.id}>
              {rows[i - 1]?.group !== entry.group && (
                <div className="list-head" aria-hidden="true">
                  {entry.group}
                </div>
              )}
              <button
                type="button"
                className={`picker-item navigation-option ${selected === i ? "active" : ""}`}
                id={optionId(i)}
                role="option"
                aria-selected={selected === i}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(entry.id)}
                onClick={() => void pick(entry)}
              >
                {(entry.engine || entry.group === "Slack") && (
                  <span className="navigation-icon">
                    {entry.engine ? <EngineIcon engine={entry.engine} size={16} /> : <Icon d={THREAD_ICON} size={16} />}
                    {entry.mark && entry.mark !== "idle" && <RowMark state={entry.mark} />}
                  </span>
                )}
                <span className="navigation-copy">
                  <span className="navigation-title">{entry.title}</span>
                  <span className="navigation-detail muted small">
                    {entry.detail}
                    {entry.mark && entry.mark !== "idle" ? ` · ${ROW_LABEL[entry.mark]}` : ""}
                  </span>
                </span>
              </button>
            </div>
          ))}
        </div>
        {error && (
          <p className="navigation-empty bad" role="alert">
            {error}
          </p>
        )}
        {opening && (
          <p className="navigation-empty muted" role="status">
            Opening Slack…
          </p>
        )}
        {connected && search.length >= 2 && results?.query !== search && (
          <p className="navigation-empty muted" role="status">
            Searching Slack…
          </p>
        )}
        {!rows.length && !(connected && search.length >= 2 && results?.query !== search) && (
          <p className="navigation-empty muted" role="status">
            No results.
          </p>
        )}
        {!state.connected && (
          <p className="muted small" role="status">
            Connecting to sessions…
          </p>
        )}
        <footer className="navigation-footer muted small">
          <span>↑ ↓ to navigate</span>
          <span>Enter to open</span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
