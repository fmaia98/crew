import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { branchKey, type State } from "@/entities/yard";
import { tilde } from "@/shared/lib";
import { BRANCH, CHECK, CHEVRON_RIGHT, FOLDER, Icon } from "@/shared/ui";
import { ChipMenu } from "./ChipMenu";

const tauriInvoke = (): ((cmd: string, args: object) => Promise<unknown>) | undefined => (window as any).__TAURI__?.core?.invoke;

export const parentOf = (path: string) => (path.lastIndexOf("/") <= 0 ? "/" : path.slice(0, path.lastIndexOf("/")));
const joinPath = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;

export function FolderPicker(props: {
  host: string;
  home: string;
  workspace: string;
  value: string;
  recent: string[];
  dirs: State["dirs"];
  listDirs(path: string, host: string): void;
  onChange(path: string): void;
  placeholder?: string;
}) {
  const { host, home, workspace, value, recent } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) {
      setQuery("");
      setCursor(0);
    }
  }, [open]);

  const browsing = query.startsWith("/") || query.startsWith("~");
  const expanded = query.replace(/^~(?=\/|$)/, home);
  const dir = browsing ? (expanded.endsWith("/") ? expanded.replace(/(.)\/+$/, "$1") : parentOf(expanded)) : "";
  const stem = browsing && !expanded.endsWith("/") ? baseName(expanded) : "";
  const listing = browsing ? props.dirs[branchKey(host, dir)] : undefined;
  useEffect(() => {
    if (!open || !browsing || !dir) return;
    const timer = setTimeout(() => props.listDirs(dir, host), 120);
    return () => clearTimeout(timer);
  }, [open, browsing, dir, host]);

  const projects = props.dirs[branchKey(host, workspace)];
  useEffect(() => {
    if (open && workspace) props.listDirs(workspace, host);
  }, [open, workspace, host]);

  type Row = { path: string; name: string; detail: string; git?: boolean; browse?: boolean; section?: string };
  const rows: Row[] = useMemo(() => {
    if (browsing) {
      const lower = stem.toLowerCase();
      const children = (listing?.dirs ?? [])
        .filter((d) => d.name.toLowerCase().startsWith(lower) && (lower.startsWith(".") || !d.name.startsWith(".")))
        .slice(0, 200)
        .map((d) => ({ path: joinPath(dir, d.name), name: d.name, detail: "", git: d.git, browse: true }));
      const self = !stem && dir && !listing?.missing && !listing?.file && !listing?.error ? [{ path: dir, name: `Use ${tilde(dir, home)}`, detail: "" }] : [];
      return [...self, ...children];
    }
    const lower = query.toLowerCase();
    const gitIn = new Map((projects?.dirs ?? []).map((d) => [joinPath(workspace, d.name), d.git]));
    const recents = recent
      .filter((p) => p.toLowerCase().includes(lower))
      .slice(0, lower ? 12 : 5)
      .map((p) => ({ path: p, name: baseName(p), detail: tilde(p, home), git: gitIn.get(p), browse: true, section: "Recent" }));
    const shown = new Set(recents.map((r) => r.path));
    const inWorkspace = (projects?.dirs ?? [])
      .filter((d) => !d.name.startsWith(".") && d.name.toLowerCase().includes(lower))
      .map((d) => ({ path: joinPath(workspace, d.name), name: d.name, detail: "", git: d.git, browse: true, section: `In ${tilde(workspace, home)}` }))
      .filter((r) => !shown.has(r.path))
      .slice(0, 200);
    return [...recents, ...inWorkspace];
  }, [browsing, stem, listing, dir, query, recent, home, projects, workspace]);
  useEffect(() => setCursor(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-row="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const pick = (path: string) => {
    props.onChange(path);
    setOpen(false);
  };
  const browseInto = (path: string) => setQuery(`${tilde(path, home)}/`);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const row = rows[cursor];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (row) pick(row.path);
    } else if (e.key === "Tab" && row?.browse) {
      e.preventDefault();
      browseInto(row.path);
    }
  };
  const invoke = host === "local" ? tauriInvoke() : undefined;
  const chooseInFinder = async () => {
    setOpen(false);
    try {
      const picked = await invoke!("plugin:dialog|open", { options: { directory: true, multiple: false, defaultPath: value || home } });
      if (typeof picked === "string") props.onChange(picked);
    } catch (err) {
      console.error("folder dialog failed", err);
    }
  };

  return (
    <ChipMenu
      icon={<Icon d={FOLDER} />}
      label={value ? baseName(value) : (props.placeholder ?? "Choose a folder")}
      menuLabel="Folders"
      title={value}
      open={open}
      setOpen={setOpen}
      wide
    >
      <input
        className="menu-search"
        autoFocus
        placeholder="Search folders, or type a path"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
        spellCheck={false}
        aria-label="Folder"
      />
      <div className="menu-list" ref={list} role="listbox">
        {rows.map((row, i) => [
          row.section && row.section !== rows[i - 1]?.section && (
            <div key={`head-${row.section}`} className="picker-head">
              {row.section}
            </div>
          ),
          <div
            key={row.path + i}
            data-row={i}
            role="option"
            aria-selected={i === cursor}
            className={`picker-item menu-item folder-row ${i === cursor ? "cursor" : ""} ${row.path === value ? "active" : ""}`}
            onMouseEnter={() => setCursor(i)}
            onClick={() => pick(row.path)}
          >
            <Icon d={row.git ? BRANCH : FOLDER} />
            <span className="folder-name">{row.name}</span>
            {row.detail && <span className="muted small folder-detail">{row.detail}</span>}
            {row.path === value && <Icon d={CHECK} />}
            {row.browse && (
              <button
                type="button"
                className="btn-icon folder-open"
                aria-label={`Open ${row.name}`}
                title="Show the folders inside (Tab)"
                onClick={(e) => {
                  e.stopPropagation();
                  browseInto(row.path);
                }}
              >
                <Icon d={CHEVRON_RIGHT} size={12} />
              </button>
            )}
          </div>,
        ])}
        {browsing && listing?.missing && <div className="picker-empty">{tilde(listing.missing, home)} doesn’t exist.</div>}
        {browsing && listing?.file && <div className="picker-empty">{tilde(listing.file, home)} is a file, not a folder.</div>}
        {browsing && listing?.error && <div className="picker-empty">{listing.error}</div>}
        {browsing && listing && !listing.error && !listing.missing && !listing.file && rows.length === 0 && (
          <div className="picker-empty">
            No folder in {tilde(dir, home)} starts with “{stem}”.
          </div>
        )}
        {browsing && !listing && <div className="picker-empty">Loading…</div>}
        {!browsing && rows.length === 0 && (
          <div className="picker-empty">
            {!projects && !query
              ? "Loading…"
              : query
                ? "No folder matches. Start with / or ~ to type a path."
                : "No folders here yet. Start with / or ~ to type a path."}
          </div>
        )}
      </div>
      {(!browsing || invoke) && <div className="menu-divider" />}
      {!browsing && (
        <button type="button" className="picker-item menu-item" onClick={() => browseInto(workspace || home || "/")}>
          <Icon d={FOLDER} />
          <span>Browse folders…</span>
        </button>
      )}
      {invoke && (
        <button type="button" className="picker-item menu-item" onClick={chooseInFinder}>
          <Icon d={FOLDER} />
          <span>Choose in Finder…</span>
        </button>
      )}
    </ChipMenu>
  );
}
