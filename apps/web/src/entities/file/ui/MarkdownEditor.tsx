import { createContext, type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { FileLinks, Markdown } from "@/entities/message/@x/file";
import type { Actions } from "@/entities/yard/@x/file";
import type { Item } from "@/shared/api";
import { relativeTo } from "@/shared/lib";
import { type ChangeBlock, changeBlocks, proposedRewrite } from "../lib/markdownChanges";

interface EditorSession {
  id: string;
  engine: string;
  items: Item[];
  busy: boolean;
  actions: Actions;
}
export const MarkdownSession = createContext<EditorSession | null>(null);

interface Selection {
  start: number;
  end: number;
  selected: string;
}

interface Review {
  selection: Selection;
  blocks: ChangeBlock[];
  decisions: Record<number, boolean>;
  fromDisk?: boolean;
}

export function MarkdownEditor({ path, fallback }: { path: string; fallback?: string }) {
  const session = useContext(MarkdownSession);
  const openFile = useContext(FileLinks);
  const [mode, setMode] = useState<"Edit" | "Preview" | "Split">(() => (matchMedia("(max-width: 700px)").matches ? "Preview" : "Split"));
  const [base, setBase] = useState<string>();
  const [text, setText] = useState("");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const [rewriting, setRewriting] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [request, setRequest] = useState<{ marker: string; selection: Selection }>();
  const [review, setReview] = useState<Review>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const lastTurn = useRef<string | undefined>(undefined);
  const actions = session?.actions;
  const sid = session?.id;

  useEffect(() => {
    if (!actions || !sid) return;
    let current = true;
    setLoading(true);
    setLoadError("");
    setError("");
    void actions.readMarkdown(sid, path).then((file) => {
      if (!current) return;
      setLoading(false);
      setSelection(undefined);
      setReview(undefined);
      setRequest(undefined);
      if ("error" in file) {
        setLoadError(file.error);
      } else {
        setBase(file.text);
        setText(file.text.replace(/\r\n/g, "\n"));
      }
    });
    return () => {
      current = false;
    };
  }, [actions, sid, path, attempt]);

  const items = session?.items;
  useEffect(() => {
    if (!request || !items) return;
    const first = items.findIndex((item) => item.kind === "user" && item.text.includes(request.marker));
    if (first < 0) return;
    let result: string | undefined;
    let ended = false;
    for (const item of items.slice(first + 1)) {
      if (item.kind === "user" && !item.steered) break;
      if (item.kind === "turn" && item.end != null) ended = true;
      if (item.kind === "assistant" && !item.streaming) result = proposedRewrite(item.text) ?? result;
    }
    if (result !== undefined) {
      const blocks = changeBlocks(request.selection.selected, result);
      if (blocks.some((block) => block.before !== block.after)) {
        setReview({ selection: request.selection, blocks, decisions: {} });
      } else {
        setError("The agent returned the selection unchanged.");
      }
      setRequest(undefined);
    } else if (ended && !session?.busy) {
      setError("The agent did not return a proposed replacement.");
      setRequest(undefined);
    }
  }, [items, request, session?.busy]);

  const changed = base !== undefined && base.replace(/\r\n/g, "\n") !== text;
  const completedTurn = session?.busy ? undefined : session?.items.findLast((item) => item.kind === "turn" && item.end != null)?.key;
  useEffect(() => {
    if (!completedTurn || !actions || !sid || base === undefined || loading) return;
    const previous = lastTurn.current;
    lastTurn.current = completedTurn;
    if (!previous || previous === completedTurn || changed || request || review || saving) return;
    let current = true;
    void actions.readMarkdown(sid, path).then((file) => {
      if (!current || "error" in file || file.text === base) return;
      const next = file.text.replace(/\r\n/g, "\n");
      const blocks = changeBlocks(text, next);
      if (blocks.some((block) => block.before !== block.after)) {
        setBase(file.text);
        setReview({ selection: { start: 0, end: text.length, selected: text }, blocks, decisions: {}, fromDisk: true });
      }
    });
    return () => {
      current = false;
    };
  }, [completedTurn, actions, sid, path, base, text, changed, request, review, saving, loading]);
  const waiting = review?.blocks.filter((block, index) => block.before !== block.after && review.decisions[index] === undefined).length ?? 0;
  const link = openFile ? (target: string) => openFile(relativeTo(path, target)) : null;

  async function save() {
    if (!session || base === undefined || !changed || waiting || loading) return;
    setSaving(true);
    setError("");
    const body = base.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
    const result = await session.actions.saveMarkdown(session.id, path, base, body);
    if (result.error) setError(result.error);
    else setBase(body);
    setSaving(false);
  }

  function selectSource() {
    const area = editor.current;
    if (!area || area.selectionStart === area.selectionEnd) return;
    const start = area.selectionStart,
      end = area.selectionEnd;
    setSelection({ start, end, selected: text.slice(start, end) });
  }

  function selectPreview() {
    const range = window.getSelection();
    const selected = range?.toString();
    if (!selected || !range?.anchorNode || !preview.current?.contains(range.anchorNode)) return;
    const start = text.indexOf(selected);
    if (start >= 0 && text.indexOf(selected, start + 1) < 0) setSelection({ start, end: start + selected.length, selected });
  }

  function ask(event: FormEvent) {
    event.preventDefault();
    if (!session || !selection || !instruction.trim() || request || waiting) return;
    if (selection.selected.length > 20_000) {
      setError("Select up to 20,000 characters to rewrite.");
      return;
    }
    const id = crypto.randomUUID?.() ?? String(Date.now());
    const marker = `[Rewrite ${id}]`;
    const prompt = [
      `${marker} Rewrite only this Markdown selection from ${path}.`,
      instruction.trim(),
      "Return the replacement in a fenced crew-rewrite code block using a fence longer than any fence inside it. Leave the file on disk unchanged.",
      selection.selected,
    ].join("\n\n");
    setRequest({ marker, selection });
    setError("");
    setRewriting(false);
    setInstruction("");
    setSelection(undefined);
    session.actions.send(session.id, prompt);
  }

  function decide(choice: boolean, only?: number) {
    if (!review) return;
    const next = { ...review.decisions };
    for (const [index, block] of review.blocks.entries()) {
      if (block.before !== block.after && next[index] === undefined && (only === undefined || index === only)) next[index] = choice;
    }
    if (review.blocks.some((block, index) => block.before !== block.after && next[index] === undefined)) {
      setReview({ ...review, decisions: next });
      return;
    }
    const { start, end, selected } = review.selection;
    if (text.slice(start, end) !== selected) {
      setError("The selection changed before review finished. Select it again to request a new rewrite.");
    } else {
      const replacement = review.blocks.map((block, index) => (next[index] ? block.after : block.before)).join("");
      setText(text.slice(0, start) + replacement + text.slice(end));
    }
    setReview(undefined);
  }

  function reviewBlocks() {
    return review?.blocks.map((block, index) => {
      const choice = review.decisions[index];
      if (block.before === block.after || choice !== undefined) {
        return mode === "Edit" ? null : <Markdown key={index} text={choice ? block.after : block.before} />;
      }
      return (
        <article className="markdown-change" key={index}>
          {block.before && <del>{block.before}</del>}
          {block.after && <ins>{block.after}</ins>}
          <div>
            <button type="button" className="btn btn-small" onClick={() => decide(false, index)} aria-label={`Reject change ${index + 1}`}>
              Reject
            </button>
            <button type="button" className="btn-primary" onClick={() => decide(true, index)} aria-label={`Accept change ${index + 1}`}>
              Accept
            </button>
          </div>
        </article>
      );
    });
  }

  if (!session || loadError) {
    return (
      <div className="markdown-editor-preview">
        {loadError && <p className="muted small">Read only · {loadError}</p>}
        {fallback !== undefined ? (
          <FileLinks.Provider value={link}>
            <Markdown text={fallback} />
          </FileLinks.Provider>
        ) : (
          <p className="artifact-state muted">No Markdown preview available.</p>
        )}
      </div>
    );
  }

  return (
    <section className="markdown-editor" aria-label="Markdown editor">
      <header className="markdown-editor-bar">
        <span className="markdown-editor-path" title={path}>
          {path.split(/\//).slice(-2).join("/")}
        </span>
        <span className="muted small" role="status">
          {saving ? "Saving…" : loading ? "Loading…" : changed ? "Unsaved" : "Saved"}
        </span>
        <div className="mermaid-modes" role="group" aria-label="Markdown view">
          {(["Edit", "Preview", "Split"] as const).map((view) => (
            <button type="button" className="btn-text" key={view} aria-pressed={mode === view} onClick={() => setMode(view)}>
              {view}
            </button>
          ))}
        </div>
        <button type="button" className="btn-primary" disabled={!changed || saving || loading || !!waiting} onClick={() => void save()}>
          Save
        </button>
      </header>
      {error && (
        <div className="markdown-editor-warning error-line" role="alert">
          {error}
          {error.includes("changed on disk") && (
            <button type="button" className="btn-text" onClick={() => setAttempt((value) => value + 1)}>
              Reload file
            </button>
          )}
        </div>
      )}
      {base !== undefined && (
        <>
          <div className="markdown-editor-actions">
            {request ? (
              <span className="muted small" role="status">
                Waiting for {session.engine} to rewrite the selection…
              </span>
            ) : (
              selection &&
              !waiting && (
                <button type="button" className="btn btn-small" onClick={() => setRewriting(!rewriting)}>
                  Ask the agent to rewrite
                </button>
              )
            )}
            {rewriting && (
              <form className="markdown-rewrite" onSubmit={ask}>
                <input
                  aria-label="Rewrite instruction"
                  placeholder="How should the agent rewrite this?"
                  value={instruction}
                  onChange={(event) => setInstruction(event.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn btn-small" disabled={!instruction.trim()}>
                  Send
                </button>
                <button type="button" className="btn-text" onClick={() => setRewriting(false)}>
                  Cancel
                </button>
              </form>
            )}
          </div>
          <div className={`markdown-editor-panes markdown-editor-${mode.toLowerCase()}`}>
            {mode !== "Preview" && (
              <textarea
                className="markdown-editor-source"
                ref={editor}
                value={text}
                spellCheck={false}
                aria-label="Markdown source"
                onChange={(event) => {
                  setText(event.target.value);
                  setSelection(undefined);
                }}
                readOnly={!!review}
                onSelect={selectSource}
              />
            )}
            {mode !== "Edit" && (
              <div className="markdown-editor-preview" ref={preview} onMouseUp={selectPreview} onTouchEnd={selectPreview}>
                <FileLinks.Provider value={link}>
                  {waiting && review ? (
                    <section aria-label="Proposed changes" className="markdown-review-inline">
                      <Markdown text={text.slice(0, review.selection.start)} />
                      {reviewBlocks()}
                      <Markdown text={text.slice(review.selection.end)} />
                    </section>
                  ) : (
                    <Markdown text={text} />
                  )}
                </FileLinks.Provider>
              </div>
            )}
          </div>
          {!!waiting && (
            <section className="markdown-review" aria-label="Review changes">
              {mode === "Edit" && reviewBlocks()}
              <div className="markdown-review-head">
                <strong>
                  {waiting} {waiting === 1 ? "change" : "changes"}
                </strong>
                <span className="muted small">{review?.fromDisk ? "On disk" : `from ${session.engine}`}</span>
                <button type="button" className="btn btn-small" onClick={() => decide(false)}>
                  Reject all
                </button>
                <button type="button" className="btn-primary" onClick={() => decide(true)}>
                  Accept all
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
