import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { FileView, fileLabel } from "@/entities/file";
import { sessionSubagents } from "@/entities/session";
import { type Actions, homeOn, type State } from "@/entities/yard";
import { ArtifactView, artifactKinds } from "@/features/artifact";
import { ProcPane } from "@/features/processes";
import { TerminalPane } from "@/features/terminal";
import { SubagentRow } from "@/features/tool-activity";
import { type ArtifactRef, hostOf, type Item, type SessionMeta } from "@/shared/api";
import { useWidth } from "@/shared/lib";
import { CLOSE, FILE, Icon, REFRESH, Resizer } from "@/shared/ui";

const PANE_W = 420;

export function WorkPane({
  shown,
  connected,
  actions,
  meta,
  state,
  items,
  closeButton,
  onClose,
  file,
  onOpenFile,
  onCloseFile,
  artifact,
  artifactPrevious,
  boardActivity,
  artifactNonce,
  artifactOnly,
  artifactEditPending,
  onCloseArtifact,
  onOpenArtifact,
  expanded,
  chatOpen,
  onExpand,
  onChat,
}: {
  shown: boolean;
  connected: boolean;
  actions: Actions;
  meta: SessionMeta;
  state: State;
  items: Item[];
  closeButton: RefObject<HTMLButtonElement | null>;
  onClose(): void;
  file: { path: string; nonce: number } | null;
  onOpenFile(path: string): Promise<string | null>;
  onCloseFile(): void;
  artifact?: ArtifactRef;
  artifactPrevious?: ArtifactRef[];
  boardActivity?: string;
  artifactNonce?: number;
  artifactOnly: boolean;
  artifactEditPending: boolean;
  onCloseArtifact(): void;
  onOpenArtifact(id: string): void;
  expanded: boolean;
  chatOpen: boolean;
  onExpand(): void;
  onChat(): void;
}) {
  const [paneW, setPaneW] = useWidth("yard.paneWidth", PANE_W);
  const [artifactW, setArtifactW] = useWidth("yard.artifactPaneWidth", 780);
  const [tab, setTab] = useState<"terminal" | "agents" | "procs" | "file" | "artifact">(artifact ? "artifact" : "terminal");
  const maxWidth = Math.max(300, window.innerWidth - 640);
  const width = Math.min(tab === "artifact" ? artifactW : paneW, maxWidth);
  const artifactButton = useRef<HTMLButtonElement>(null);
  const artifactId = artifact?.id;
  useEffect(() => {
    if (artifactId) {
      setTab("artifact");
      requestAnimationFrame(() => artifactButton.current?.focus({ preventScroll: true }));
    } else {
      setTab((value) => (value === "artifact" ? (file ? "file" : "terminal") : value));
    }
  }, [artifactId, artifactNonce]);
  const chooseTab = (value: typeof tab) => {
    if (expanded && value !== "artifact") onExpand();
    setTab(value);
  };
  useEffect(() => {
    if (file) setTab("file");
    else setTab((t) => (t === "file" ? "terminal" : t));
  }, [file?.path, file?.nonce]);
  const [terminalUsed, setTerminalUsed] = useState(shown && !artifactOnly && !artifact);
  const agents = useMemo(() => (tab === "agents" ? sessionSubagents(items) : []), [tab, items]);
  useEffect(() => {
    if (shown && tab === "terminal" && !artifactOnly) setTerminalUsed(true);
  }, [shown, tab, artifactOnly]);
  return (
    <section id="session-workspace" className="pane" aria-label="Workspace" hidden={!shown} style={{ "--pane-w": `${width}px` } as CSSProperties}>
      <Resizer
        width={width}
        min={300}
        max={maxWidth}
        initial={tab === "artifact" ? 780 : PANE_W}
        dir={-1}
        cssVar="--pane-w"
        label="Resize the workspace pane"
        onWidth={tab === "artifact" ? setArtifactW : setPaneW}
      />
      <header className="bar tabs workspace-tabs">
        <button type="button" ref={closeButton} className="btn-icon workspace-close" aria-label="Back to conversation" onClick={onClose}>
          <Icon d={CLOSE} />
        </button>
        {!artifactOnly && (
          <>
            <button
              type="button"
              className={`tab ${tab === "terminal" ? "active" : ""}`}
              aria-pressed={tab === "terminal"}
              onClick={() => chooseTab("terminal")}
            >
              Terminal
            </button>
            <button type="button" className={`tab ${tab === "agents" ? "active" : ""}`} aria-pressed={tab === "agents"} onClick={() => chooseTab("agents")}>
              Subagents
            </button>
            <button type="button" className={`tab ${tab === "procs" ? "active" : ""}`} aria-pressed={tab === "procs"} onClick={() => chooseTab("procs")}>
              Processes
            </button>
            {file && (
              <span className={`file-tab ${tab === "file" ? "active" : ""}`}>
                <button
                  type="button"
                  className={`tab ${tab === "file" ? "active" : ""}`}
                  aria-pressed={tab === "file"}
                  aria-label={fileLabel(file.path)}
                  title={file.path}
                  onClick={() => chooseTab("file")}
                >
                  <Icon d={FILE} size={13} />
                  <span className="file-tab-name">{fileLabel(file.path)}</span>
                </button>
                <button type="button" className="btn-icon file-tab-close" aria-label={`Close ${fileLabel(file.path)}`} onClick={onCloseFile}>
                  <Icon d={CLOSE} size={12} />
                </button>
              </span>
            )}
          </>
        )}
        {artifact && (
          <span className={`file-tab ${tab === "artifact" ? "active" : ""}`}>
            <button
              type="button"
              ref={artifactButton}
              className={`tab ${tab === "artifact" ? "active" : ""}`}
              aria-pressed={tab === "artifact"}
              title={artifact.title}
              onClick={() => chooseTab("artifact")}
            >
              <Icon d={artifactKinds[artifact.kind]?.icon ?? FILE} size={13} />
              <span className="file-tab-name">
                {artifact.title}
                {artifact.kind === "todo" && artifact.summary && ` · ${artifact.summary}`}
              </span>
            </button>
            <button type="button" className="btn-icon file-tab-close" aria-label="Close artifact tab" onClick={onCloseArtifact}>
              <Icon d={CLOSE} size={12} />
            </button>
          </span>
        )}
        <span className="spacer" />
        {tab === "procs" && (
          <button type="button" className="btn-icon" aria-label="Refresh processes" onClick={() => actions.loadProcs(meta.id)}>
            <Icon d={REFRESH} />
          </button>
        )}
      </header>
      {terminalUsed && <TerminalPane sessionId={meta.id} connected={connected} visible={shown && tab === "terminal"} actions={actions} />}
      {shown && tab === "agents" && (
        <section aria-label="Session subagents" className="pane-body subagents-pane">
          {agents.length ? (
            <>
              <div className="workspace-summary">
                <strong>
                  {agents.length} {agents.length === 1 ? "subagent" : "subagents"}
                </strong>
                <span>{agents.filter((agent) => agent.state === "running").length} running</span>
              </div>
              {agents.map((agent) => (
                <SubagentRow key={agent.key} entry={agent} card />
              ))}
            </>
          ) : (
            <div className="workspace-empty">
              <Icon d="M6 4v12a3 3 0 0 0 3 3h8M6 10h11M19 8a2 2 0 1 0 0 4 2 2 0 1 0 0-4M19 17a2 2 0 1 0 0 4 2 2 0 1 0 0-4" size={20} />
              <p>No subagents in this session.</p>
            </div>
          )}
        </section>
      )}
      {shown && tab === "procs" && <ProcPane meta={meta} state={state} actions={actions} visible />}
      {file && tab === "file" && (
        <FileView sessionId={meta.id} path={file.path} nonce={file.nonce} home={homeOn(state, hostOf(meta))} actions={actions} onOpen={onOpenFile} />
      )}
      {shown && artifact && tab === "artifact" && (
        <ArtifactView
          key={artifact.id}
          reference={artifact}
          previous={artifactPrevious}
          activity={boardActivity}
          editPending={artifactEditPending}
          actions={actions}
          openArtifact={onOpenArtifact}
          onClose={onCloseArtifact}
          mode={expanded ? "canvas" : "workspace"}
          onExpand={onExpand}
          onChat={onChat}
          chatOpen={chatOpen}
        />
      )}
    </section>
  );
}
