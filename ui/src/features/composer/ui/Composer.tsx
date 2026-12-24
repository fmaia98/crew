import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentAvatar, handleOf, insertMention, leadingMention, matchAgents, mentionAt } from "@/entities/agent";
import { draftOf, keepDraft, lineCount, onAppend, type Quote, type Snippet, withQuotes } from "@/entities/draft";
import { EngineIcon } from "@/entities/engine";
import { type Cue, useVoice } from "@/entities/voice";
import type { Actions, PromptSkill, UploadTarget } from "@/entities/yard";
import type { Agent, Attachment } from "@/shared/api";
import { capitalize, dragHasFiles, pastedFiles, tooLarge, tooMany } from "@/shared/lib";
import { AnchoredPopover, ARROW_UP, CHEVRON_DOWN, Icon, MIC, PAPERCLIP, STOP, WAVES } from "@/shared/ui";
import type { ComposerDraft, PendingFile, Upload } from "../model/draft";
import { PendingChip } from "./PendingChip";
import { QuoteCard, showQuoted, useQuoteMarks } from "./QuoteCard";
import { VOICE_PHASE, VoiceBar } from "./VoiceBar";

export function Composer(props: {
  placeholder: string;
  rows: number;
  large?: boolean;
  busy?: boolean;
  queueing?: string;
  onEditLastQueued?(): boolean;
  keepText?: boolean;
  appendFor?: string;
  draft?: string;
  target: UploadTarget;
  upload?(file: File, target: UploadTarget): Promise<Attachment>;
  transcribe?(audio: Blob, target: UploadTarget): Promise<string>;
  voiceReady?(target: UploadTarget): Promise<boolean>;
  maxLength?: number;
  onSubmit(text: string, attachments: Attachment[]): void | boolean | Promise<void | boolean>;
  voice?: { scope: string; cue: { n: number; cue: Cue } | null; approval: boolean; carry?: boolean };
  settings?: { label: string; model: string; effort: string; full: boolean };
  setupTitle?: string;
  mentions?: Agent[];
  mentionHint?(agent: Agent): string | null;
  skills?: { host: string; cwd: string; load: Actions["listSkills"] };
  onDesign?(): void;
  children: ReactNode;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const setup = useRef<HTMLButtonElement>(null);
  const settingsSlot = useRef<HTMLDivElement>(null);
  const settingsOptions = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  useLayoutEffect(() => {
    const row = toolbar.current;
    const slot = settingsSlot.current;
    const options = settingsOptions.current;
    if (!row || !slot || !options) return;
    const measure = () => setCompact(row.clientWidth < 500 || options.getBoundingClientRect().width > slot.clientWidth);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(row);
    resize.observe(slot);
    resize.observe(options);
    return () => resize.disconnect();
  }, [compact, setupOpen, !!props.settings]);
  const draftKey = props.draft ?? props.appendFor;
  const [kept] = useState(() => draftOf<ComposerDraft>(draftKey));
  const [text, setText] = useState(kept?.text ?? "");
  const [quotes, setQuotes] = useState<(Quote & { key: string })[]>(kept?.quotes ?? []);
  const [focusQuote, setFocusQuote] = useState<string | null>(null);
  useQuoteMarks(quotes);
  const [snippets, setSnippets] = useState<(Snippet & { key: string })[]>(kept?.snippets ?? []);
  const [files, setFiles] = useState<PendingFile[]>(kept?.files ?? []);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const uploads = useRef(kept?.uploads ?? new Map<string, Upload>());
  const picker = useRef<HTMLInputElement>(null);
  const targetKey = JSON.stringify(props.target);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!props.appendFor) return;
    return onAppend(props.appendFor, (added) => {
      const more = added.quotes ?? [];
      const newKey = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      if (more.length) {
        const cards = more.map((q) => ({ ...q, key: newKey() }));
        setQuotes((q) => [...q, ...cards]);
        if (added.focusQuote) {
          setFocusQuote(cards[cards.length - 1].key);
          return;
        }
      }
      const rows = added.snippets ?? [];
      if (rows.length) setSnippets((list) => [...list, ...rows.map((r) => ({ ...r, key: newKey() }))]);
      const typed = added.text;
      if (typed) setText((t) => (t && !t.endsWith("\n") ? `${t}\n` : t) + typed);
      const back = added.attachments ?? [];
      if (back.length) {
        const list = back.map((a): PendingFile => ({ key: newKey(), name: a.name, size: a.size, state: "ready" }));
        list.forEach((f, i) => uploads.current.set(f.key, { target: targetKey, promise: Promise.resolve(back[i]) }));
        setFiles((cur) => [...cur, ...list]);
      }
      const el = area.current;
      if (!el) return;
      el.focus();
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = el.value.length;
        el.scrollTop = el.scrollHeight;
      });
    });
  }, [props.appendFor]);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const patch = (key: string, change: Partial<PendingFile>) => setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...change } : f)));

  const settle = (key: string, entry: Upload) =>
    entry.promise.then(
      () => uploads.current.get(key) === entry && patch(key, { state: "ready" }),
      (e) => uploads.current.get(key) === entry && patch(key, { state: "error", error: String(e?.message ?? e) }),
    );

  const startUpload = (f: PendingFile) => {
    const promise = props.upload!(f.file!, props.target);
    const entry = { target: targetKey, promise };
    uploads.current.set(f.key, entry);
    patch(f.key, { state: "uploading", error: undefined });
    settle(f.key, entry);
    return promise;
  };

  useEffect(() => {
    kept?.files.forEach((f) => {
      const u = uploads.current.get(f.key);
      if (f.state === "uploading" && u) settle(f.key, u);
    });
  }, []);

  useEffect(() => {
    if (!draftKey) return;
    const empty = text === "" && quotes.length === 0 && snippets.length === 0 && files.length === 0;
    keepDraft<ComposerDraft>(draftKey, empty ? null : { text, quotes, snippets, files, uploads: uploads.current });
  }, [draftKey, text, quotes, snippets, files]);

  const addFiles = (list: File[]) => {
    if (!props.upload || !list.length) return;
    const added = list.map((file): PendingFile => {
      const big = tooLarge(file.size);
      return {
        key: `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        size: file.size,
        file,
        preview: !big && file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        state: big ? "error" : "uploading",
        error: big ?? undefined,
      };
    });
    setFiles((cur) => [...cur, ...added]);
    added.filter((f) => f.state !== "error").forEach(startUpload);
    area.current?.focus();
  };

  const removeFile = (key: string) => {
    uploads.current.delete(key);
    const gone = files.find((f) => f.key === key);
    if (gone?.preview) URL.revokeObjectURL(gone.preview);
    setFiles((list) => list.filter((f) => f.key !== key));
    area.current?.focus();
  };

  useEffect(() => {
    files.forEach((f) => {
      const u = uploads.current.get(f.key);
      if (u && u.target !== targetKey && f.file) startUpload(f);
    });
  }, [targetKey]);

  const live = useRef(files);
  live.current = files;
  useEffect(() => () => !draftKey && live.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), []);

  const failed = files.some((f) => f.state === "error");
  const crowded = tooMany(files.length);
  const canSend = (text.trim() !== "" || quotes.length > 0 || snippets.length > 0 || files.length > 0) && !failed && !crowded && !props.busy && !sending;
  const submit = async () => {
    const value = withQuotes(
      quotes.map((q) => ({ text: q.text, note: q.note })),
      text.trim(),
      snippets.map(({ label, text }) => ({ label, text })),
    );
    if (!canSend) return;
    setSending(true);
    try {
      const attachments = await Promise.all(
        files.map((f) => {
          const u = uploads.current.get(f.key);
          return u && u.target === targetKey ? u.promise : startUpload(f);
        }),
      );
      if ((await props.onSubmit(value, attachments)) === false) return;
      voice.sent();
      if (!props.keepText) {
        setText("");
        setQuotes([]);
        setSnippets([]);
        files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
        uploads.current.clear();
        setFiles([]);
        if (draftKey) keepDraft(draftKey, null);
      }
    } catch {
    } finally {
      setSending(false);
    }
  };
  const textNow = useRef(text);
  textNow.current = text;
  const targetNow = useRef(props.target);
  targetNow.current = props.target;
  const [hostVoice, setHostVoice] = useState(false);
  const voiceTargetKey = `${props.target.host ?? ""}\n${props.target.sessionId ?? ""}`;
  useEffect(() => {
    if (!props.voiceReady || !props.transcribe) return setHostVoice(false);
    let live = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      void props.voiceReady!(targetNow.current).then((ok) => {
        if (!live) return;
        setHostVoice(ok);
        if (!ok) timer = setTimeout(check, ++tries < 10 ? 1_000 : 60_000);
      });
    };
    check();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [voiceTargetKey, !!props.voiceReady]);
  const voice = useVoice({
    text: () => textNow.current,
    setText: (t) => {
      textNow.current = t;
      setText(t);
    },
    submit: () => void submit(),
    cue: props.voice?.cue,
    scope: props.voice?.scope,
    carry: props.voice?.carry,
    transcribe: hostVoice && props.transcribe ? (audio) => props.transcribe!(audio, targetNow.current) : undefined,
  });
  const voiceOn = voice.mode.phase !== "off";
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const mention = props.mentions?.length ? mentionAt(text, caret) : null;
  const offered = mention && dismissed !== text ? matchAgents(props.mentions!, mention.query) : [];
  useEffect(() => setPick(0), [mention?.query, offered.length]);
  const skillQuery = /^\s*\/([a-zA-Z0-9_-]*)$/.exec(text)?.[1]?.toLowerCase();
  const [catalog, setCatalog] = useState<{ scope: string; entries: PromptSkill[] }>();
  const skillScope = props.skills;
  const skillKey = skillScope ? `${skillScope.host}\n${skillScope.cwd}` : "";
  const showSkills = !!skillScope && skillQuery !== undefined && dismissed !== text;
  useEffect(() => {
    if (!showSkills || !skillScope) return;
    let live = true;
    void skillScope.load(skillScope.host, skillScope.cwd).then((entries) => {
      if (live) setCatalog({ scope: skillKey, entries });
    });
    return () => {
      live = false;
    };
  }, [showSkills, skillKey]);
  const matchingSkills =
    showSkills && catalog?.scope === skillKey ? catalog.entries.filter((skill) => skill.name.startsWith(skillQuery ?? "")).slice(0, 8) : [];
  useEffect(() => setPick(0), [skillQuery, matchingSkills.length]);
  const chooseSkill = (skill: PromptSkill) => {
    const value = `/${skill.name} `;
    setText(value);
    setCaret(value.length);
    area.current?.focus();
  };
  const routed = props.mentions ? leadingMention(text, props.mentions) : null;
  const hint = routed && props.mentionHint ? props.mentionHint(routed.agent) : null;
  const choose = (agent: Agent) => {
    if (!mention) return;
    const next = insertMention(text, mention.start, caret, handleOf(agent));
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = next.caret;
    });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const choices = matchingSkills.length || offered.length;
    if (choices && !e.nativeEvent.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setPick((p) => (p + (e.key === "ArrowDown" ? 1 : choices - 1)) % choices);
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        if (matchingSkills.length) chooseSkill(matchingSkills[Math.min(pick, matchingSkills.length - 1)]);
        else choose(offered[Math.min(pick, offered.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(text);
        return;
      }
    }
    if (e.key === "ArrowUp" && text === "" && props.onEditLastQueued?.()) {
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div
      className={`composer ${props.large ? "composer-large" : ""} ${dragging ? "composer-drop" : ""}`}
      onDragOver={(e) => {
        if (!props.upload || !dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {voiceOn && (
        <VoiceBar
          state={voice.mode.phase === "waiting" && props.voice?.approval ? "Waiting for your approval" : VOICE_PHASE[voice.mode.phase]}
          phase={voice.mode.phase}
          canSpeak={voice.canSpeak}
          onStop={voice.stopSpeaking}
          onEnd={voice.toggleVoice}
        />
      )}
      {files.length > 0 && (
        <div className="attachments" aria-label="Attachments">
          {files.map((f) => (
            <PendingChip key={f.key} file={f} onRemove={() => removeFile(f.key)} />
          ))}
        </div>
      )}
      {crowded && (
        <div className="attachments-error error-line small" role="alert">
          {crowded}
        </div>
      )}
      {quotes.length > 0 && (
        <div className="composer-quotes" aria-label="Quoted">
          {quotes.map((q, i) => (
            <QuoteCard
              key={q.key}
              text={q.text}
              number={quotes.length > 1 ? i + 1 : undefined}
              note={q.note ?? ""}
              focus={focusQuote === q.key}
              onFocused={() => setFocusQuote(null)}
              onNote={(note) => setQuotes((list) => list.map((x) => (x.key === q.key ? { ...x, note } : x)))}
              onShow={q.range ? () => showQuoted(q.range!) : undefined}
              onDone={() => area.current?.focus()}
              onSend={() => void submit()}
              onRemove={() => {
                setQuotes((list) => list.filter((x) => x.key !== q.key));
                area.current?.focus();
              }}
            />
          ))}
        </div>
      )}
      {snippets.length > 0 && (
        <div className="composer-quotes" aria-label="Terminal output">
          {snippets.map((sn) => (
            <QuoteCard
              key={sn.key}
              text={sn.text}
              label={`${sn.label} · ${lineCount(sn.text) === 1 ? "1 line" : `${lineCount(sn.text)} lines`}`}
              removeLabel="Remove terminal output"
              onRemove={() => {
                setSnippets((list) => list.filter((x) => x.key !== sn.key));
                area.current?.focus();
              }}
            />
          ))}
        </div>
      )}
      {hint && (
        <div className="mention-route small" role="status">
          <AgentAvatar agent={routed!.agent} size="xs" />
          {hint}
        </div>
      )}
      {offered.length > 0 && (
        <div className="mention-list" id="mention-list" role="listbox" aria-label="Mates">
          {offered.map((a, i) => (
            <button
              type="button"
              className={`picker-item menu-item ${i === pick ? "active" : ""}`}
              key={a.id}
              id={`mention-${a.id}`}
              role="option"
              aria-selected={i === pick}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(a)}
            >
              <AgentAvatar agent={a} size="sm" />
              <span className="mention-name">{a.name}</span>
              {handleOf(a) !== a.name && <span className="muted small mention-handle">@{handleOf(a)}</span>}
              {a.about && <span className="muted small mention-about">{a.about}</span>}
            </button>
          ))}
        </div>
      )}
      {matchingSkills.length > 0 && (
        <div className="mention-list" id="skill-list" role="listbox" aria-label="Skills">
          {matchingSkills.map((skill, i) => (
            <button
              key={skill.name}
              id={`skill-${skill.name}`}
              type="button"
              className={`picker-item menu-item ${i === pick ? "active" : ""}`}
              role="option"
              aria-selected={i === pick}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => chooseSkill(skill)}
            >
              <span className="mention-name">/{skill.name}</span>
              {skill.description && <span className="muted small mention-about">{skill.description}</span>}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        aria-label="Message"
        rows={props.rows}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        value={text}
        aria-autocomplete={props.mentions || props.skills ? "list" : undefined}
        aria-expanded={props.mentions || props.skills ? offered.length + matchingSkills.length > 0 : undefined}
        aria-controls={matchingSkills.length ? "skill-list" : offered.length ? "mention-list" : undefined}
        aria-activedescendant={
          matchingSkills.length
            ? `skill-${matchingSkills[Math.min(pick, matchingSkills.length - 1)].name}`
            : offered.length
              ? `mention-${offered[Math.min(pick, offered.length - 1)].id}`
              : undefined
        }
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          voice.typed(e.target.value);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          if (!props.upload) return;
          const pasted = pastedFiles(e.clipboardData);
          if (!pasted.length) return;
          e.preventDefault();
          addFiles(pasted);
        }}
        autoFocus
      />
      <div ref={toolbar} className={`composer-row ${props.settings ? "session-toolbar" : ""}`}>
        <div className="composer-controls">
          <button
            type="button"
            className="btn-icon attach-btn"
            aria-label="Attach files"
            disabled={!props.upload}
            title={props.upload ? "Attach files" : "Attachments are not supported here"}
            onClick={() => picker.current?.click()}
          >
            <Icon d={PAPERCLIP} size={16} />
          </button>
          {props.onDesign && (
            <button
              type="button"
              className="btn-icon attach-btn design-btn"
              aria-label="New design with Claude"
              title="New design with Claude: a Claude design sub-session beside this one"
              onClick={props.onDesign}
            >
              <EngineIcon engine="claude" size={16} />
            </button>
          )}
          {!voiceOn && (
            <button
              type="button"
              className={`btn-icon attach-btn mic-btn${voice.dictating ? " listening" : ""}`}
              aria-label={voice.unavailable ? "Dictate (not available here)" : voice.dictating ? "Stop dictation" : "Dictate"}
              aria-pressed={voice.dictating}
              aria-disabled={voice.unavailable ? true : undefined}
              title={voice.unavailable ?? (voice.dictating ? "Stop dictation (Esc)" : "Dictate")}
              onClick={voice.toggleDictation}
            >
              <Icon d={voice.dictating ? STOP : MIC} size={16} />
            </button>
          )}
          {props.voice && (
            <button
              type="button"
              className={`btn-icon attach-btn voice-btn${voiceOn ? " on" : ""}`}
              aria-label="Voice mode"
              aria-disabled={voice.unavailable ? true : undefined}
              aria-pressed={voiceOn}
              title={voice.unavailable ?? (voiceOn ? "Turn off voice mode (Esc)" : "Voice mode: talk, it sends after a pause and reads the answer aloud")}
              onClick={voice.toggleVoice}
            >
              <Icon d={WAVES} size={16} />
            </button>
          )}
          <input
            ref={picker}
            type="file"
            disabled={!props.upload}
            multiple
            hidden
            aria-label="Attach files"
            onChange={(e) => {
              addFiles(Array.from(e.currentTarget.files ?? []));
              e.currentTarget.value = "";
            }}
          />
          {props.settings ? (
            <div ref={settingsSlot} className={`composer-settings-slot ${compact ? "compact" : ""}`}>
              {!setupOpen && (
                <div key={compact ? "measure" : "options"} ref={settingsOptions} className="composer-settings-options" inert={compact || undefined}>
                  {props.children}
                </div>
              )}
              {compact && (
                <button
                  type="button"
                  ref={setup}
                  className={`btn-quiet composer-setup ${props.settings.full ? "permission-full" : ""}`}
                  aria-label={`${props.setupTitle ?? "Session setup"}: ${props.settings.label}`}
                  aria-haspopup="dialog"
                  aria-expanded={setupOpen}
                  title={props.settings.label}
                  onClick={() => setSetupOpen(!setupOpen)}
                >
                  <span className="setup-model">{props.settings.model}</span>
                  {!props.settings.full && props.settings.effort && <span className="setup-effort">· {capitalize(props.settings.effort)}</span>}
                  {props.settings.full && <Icon d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z" size={14} />}
                  <Icon d={CHEVRON_DOWN} size={12} />
                </button>
              )}
              {compact && setupOpen && (
                <AnchoredPopover anchor={setup} label={props.setupTitle ?? "Session setup"} variant="session-setup-popover" onClose={() => setSetupOpen(false)}>
                  <div className="popover-heading">
                    <strong>{props.setupTitle ?? "Session setup"}</strong>
                  </div>
                  <div className="setup-options">{props.children}</div>
                </AnchoredPopover>
              )}
            </div>
          ) : (
            props.children
          )}
        </div>
        {!props.settings && <span className="spacer" />}
        <button
          type="button"
          className="send"
          aria-label={props.queueing ? "Add to queue" : "Send"}
          title={props.queueing ? props.queueing.charAt(0).toUpperCase() + props.queueing.slice(1) : undefined}
          disabled={!canSend}
          onClick={submit}
        >
          {sending ? <span className="send-wait" aria-label="Uploading" /> : <Icon d={ARROW_UP} width={2.5} />}
        </button>
      </div>
      {voice.error && (
        <div className="voice-error error-line small" role="alert">
          {voice.error}
          {voice.unavailable && voice.away && (
            <a className="voice-away" href={location.href} target="_blank" rel="noopener noreferrer">
              {voice.away}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
