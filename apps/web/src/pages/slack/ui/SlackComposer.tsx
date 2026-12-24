import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  applyFormat,
  applyLink,
  type CallableAgent,
  calledAgents,
  composerKey,
  linkUrl,
  mentionedPeople,
  mentionQuery,
  type SlackFormat,
  suggestMentions,
} from "@/entities/slack";
import { dragHasFiles, humanSize, pastedFiles, tooLarge } from "@/shared/lib";
import { AnchoredPopover, Icon } from "@/shared/ui";
import { CLOSE } from "./icons";
import { SlackFace } from "./SlackFace";

const ARROW_UP = "M12 19V5M5 12l7-7 7 7";
const PAPERCLIP = "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48";

const MAX_FILES = 10;

const FORMATS: { format: SlackFormat; label: string; d: string; keys?: string }[] = [
  { format: "bold", label: "Bold", d: "M7 5h6a3.5 3.5 0 0 1 0 7H7ZM7 12h7a3.5 3.5 0 0 1 0 7H7Z", keys: "b" },
  { format: "italic", label: "Italic", d: "M10 5h8M6 19h8M14 5l-4 14", keys: "i" },
  {
    format: "strike",
    label: "Strikethrough",
    d: "M4 12h16M16 7.5C15.5 6 14 5 12 5c-2.5 0-4 1.3-4 3 0 1 .5 1.8 1.5 2.5M8 16.500c.5 1.500 2 2.500 4 2.500 2.500 0 4-1.300 4-3 0-.700-.200-1.300-.700-1.800",
  },
  { format: "code", label: "Code", d: "M8 8l-4 4 4 4M16 8l4 4-4 4" },
  { format: "block", label: "Code block", d: "M4 5h16v14H4ZM9 10l-2 2 2 2M15 10l2 2-2 2" },
  { format: "quote", label: "Quote", d: "M5 5v14M10 8h9M10 12h9M10 16h6" },
  { format: "bullets", label: "Bulleted list", d: "M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" },
  {
    format: "numbers",
    label: "Numbered list",
    d: "M10 7h10M10 12h10M10 17h10M4 5.500l1.500-.500v4M4 14.500c0-1 2.500-1 2.500.200 0 .800-2.500 1.800-2.500 3.300h2.500",
  },
];
const LINK = "M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1";

export function SlackComposer({
  placeholder,
  disabled,
  agents,
  people,
  send,
  upload,
}: {
  placeholder: string;
  disabled: boolean;
  agents: CallableAgent[];
  people: CallableAgent[];
  send(text: string, mentions: string[], people: string[]): Promise<{ error?: string }>;
  upload?(files: File[], text: string, mentions: string[], people: string[]): Promise<{ error?: string }>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const add = (list: File[]) => {
    if (!list.length) return;
    if (!upload) return setError("Allow files for your Slack on the Connectors page first.");
    const big = list.map((f) => tooLarge(f.size)).find(Boolean);
    if (big) return setError(big);
    setError(null);
    setFiles((was) => {
      const next = [...was, ...list];
      if (next.length > MAX_FILES) setError(`${MAX_FILES} files at most in one message.`);
      return next.slice(0, MAX_FILES);
    });
  };
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const selectAfter = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const at = selectAfter.current;
    if (at === null || !box.current) return;
    selectAfter.current = null;
    box.current.focus();
    box.current.setSelectionRange(at[0], at[1]);
  }, [text]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const listId = useId();
  const query = agents.length || people.length ? mentionQuery(text, caret) : null;
  const suggestions = query === null || dismissed === text ? [] : suggestMentions(agents, people, query);
  const highlighted = Math.min(active, suggestions.length - 1);
  useEffect(() => setActive(0), [query, suggestions.length]);
  useEffect(() => {
    if (suggestions.length) document.getElementById(`${listId}-${highlighted}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, highlighted, suggestions.length]);
  const called = calledAgents(text, agents);
  const mentioned = mentionedPeople(text, people, picked);
  const edit = (next: { text: string; start: number; end: number }) => {
    setText(next.text);
    setCaret(next.end);
    selectAfter.current = [next.start, next.end];
  };
  const pick = (a: CallableAgent) => {
    const start = text.slice(0, caret).lastIndexOf("@");
    const next = `${text.slice(0, start)}@${a.handle} ${text.slice(caret)}`;
    const at = start + a.handle.length + 2;
    if (a.person) setPicked((was) => [...was.filter((id) => id !== a.id), a.id]);
    edit({ text: next, start: at, end: at });
  };
  const selection = (): [number, number] => [box.current?.selectionStart ?? text.length, box.current?.selectionEnd ?? text.length];
  const format = (f: SlackFormat) => {
    const [start, end] = selection();
    edit(applyFormat(text, start, end, f));
  };
  const [link, setLink] = useState<{ url: string; label: string; start: number; end: number } | null>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const openLink = () => {
    const [start, end] = selection();
    setLink({ url: "", label: text.slice(start, end), start, end });
  };
  const url = link ? linkUrl(link.url) : null;
  const addLink = () => {
    if (!link || !url) return;
    edit(applyLink(text, link.start, link.end, url, link.label));
    setLink(null);
  };
  const go = async () => {
    const t = text.trim();
    if ((!t && !files.length) || sending) return;
    setSending(true);
    setError(null);
    const who = mentionedPeople(t, people, picked).map((p) => p.id);
    const r = files.length && upload ? await upload(files, t, calledAgents(t, agents), who) : await send(t, calledAgents(t, agents), who);
    setSending(false);
    if (r.error) setError(r.error);
    else {
      setText("");
      setPicked([]);
      setFiles([]);
    }
  };
  const hint = [
    called.length
      ? `Calls ${agents
          .filter((a) => called.includes(a.id))
          .map((a) => a.name)
          .join(", ")}: it answers here if its app is in this conversation`
      : "",
    mentioned.length ? `Mentions ${mentioned.map((p) => p.name).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="slack-compose">
      {suggestions.length > 0 && (
        <div className="mention-list slack-mention-list" id={listId} role="listbox" aria-label="People and agents">
          {suggestions.map((a, i) => (
            <button
              type="button"
              key={`${a.person ? "p" : "a"}-${a.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === highlighted}
              tabIndex={-1}
              className={`picker-item menu-item ${i === highlighted ? "active" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(a)}
            >
              {a.person && <SlackFace name={a.name} src={a.face} />}
              <strong>{a.name}</strong>
              {!a.person && <span className="muted small">@{a.handle}</span>}
            </button>
          ))}
        </div>
      )}
      <div
        className={`composer slack-composer ${over ? "drop-over" : ""}`}
        onDragOver={(e) => {
          if (!dragHasFiles(e.dataTransfer) || disabled) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={(e) => {
          if (!dragHasFiles(e.dataTransfer) || disabled) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          add([...e.dataTransfer.files]);
        }}
      >
        {link && (
          <AnchoredPopover anchor={linkButton} label="Add a link" onClose={() => setLink(null)}>
            <form
              className="slack-link-form"
              onSubmit={(e) => {
                e.preventDefault();
                addLink();
              }}
            >
              <label>
                <span className="muted small">Text</span>
                <input className="field" value={link.label} placeholder="What it says" onChange={(e) => setLink({ ...link, label: e.target.value })} />
              </label>
              <label>
                <span className="muted small">Link</span>
                <input
                  className="field"
                  autoFocus
                  value={link.url}
                  placeholder="https://"
                  inputMode="url"
                  onChange={(e) => setLink({ ...link, url: e.target.value })}
                />
              </label>
              <div className="composer-row">
                <span className="spacer" />
                <button type="button" className="btn" onClick={() => setLink(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={!url}>
                  Add link
                </button>
              </div>
            </form>
          </AnchoredPopover>
        )}
        <textarea
          ref={box}
          rows={1}
          aria-label={placeholder}
          placeholder={disabled ? "Your Slack is not connected" : placeholder}
          value={text}
          disabled={disabled}
          aria-autocomplete={agents.length || people.length ? "list" : undefined}
          aria-expanded={agents.length || people.length ? suggestions.length > 0 : undefined}
          aria-controls={suggestions.length ? listId : undefined}
          aria-activedescendant={suggestions.length ? `${listId}-${highlighted}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissed(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onPaste={(e) => {
            const pasted = pastedFiles(e.clipboardData);
            if (!pasted.length) return;
            e.preventDefault();
            add(pasted);
          }}
          onKeyDown={(e) => {
            const mark = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey ? FORMATS.find((f) => f.keys === e.key.toLowerCase()) : undefined;
            if (mark) {
              e.preventDefault();
              format(mark.format);
              return;
            }
            const k = composerKey({ key: e.key, shiftKey: e.shiftKey, composing: e.nativeEvent.isComposing }, suggestions, highlighted, query);
            if (!k) return;
            e.preventDefault();
            if (k.do === "move") setActive(k.to);
            else if (k.do === "pick") pick(k.agent);
            else if (k.do === "send") void go();
            else {
              e.stopPropagation();
              setDismissed(text);
            }
          }}
        />
        {files.length > 0 && (
          <ul className="slack-pending" aria-label="Files to send">
            {files.map((f, i) => (
              <li key={i} className="slack-file slack-file-plain small">
                <span className="slack-file-kind">{f.type.startsWith("image/") ? "Image" : f.type.startsWith("video/") ? "Video" : "File"}</span>
                <span className="slack-file-name">{f.name}</span>
                <span className="muted">{humanSize(f.size)}</span>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Remove ${f.name}`}
                  disabled={sending}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                >
                  <Icon d={CLOSE} size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="composer-row slack-composer-bottom">
          <div className="slack-format" role="toolbar" aria-label="Formatting">
            {FORMATS.map((f) => (
              <button
                key={f.format}
                type="button"
                className="btn-icon"
                aria-label={f.label}
                title={f.label}
                disabled={disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format(f.format)}
              >
                <Icon d={f.d} size={15} />
              </button>
            ))}
            <button
              ref={linkButton}
              type="button"
              className="btn-icon"
              aria-label="Link"
              title="Link"
              aria-haspopup="dialog"
              aria-expanded={!!link}
              disabled={disabled}
              onClick={openLink}
            >
              <Icon d={LINK} size={15} />
            </button>
            <span className="slack-format-gap" aria-hidden="true" />
            <button
              type="button"
              className="btn-icon"
              aria-label="Attach files"
              title="Attach files, images or videos"
              disabled={disabled}
              onClick={() => (upload ? picker.current?.click() : setError("Allow files for your Slack on the Connectors page first."))}
            >
              <Icon d={PAPERCLIP} size={15} />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Files to attach"
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
          </div>
          <button type="button" className="send" aria-label="Send" disabled={disabled || sending || (!text.trim() && !files.length)} onClick={() => void go()}>
            {sending ? <span className="send-wait" aria-label="Sending" /> : <Icon d={ARROW_UP} width={2.5} />}
          </button>
          <span className="muted small slack-compose-hint">
            {sending && files.length ? "Sending to Slack…" : hint || "Sends as you, in Slack · @ to mention someone"}
          </span>
        </div>
      </div>
      {error && (
        <p className="small automation-reason" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
