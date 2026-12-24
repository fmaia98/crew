import { useState } from "react";
import type { Item, Question } from "@/shared/api";
import { answersFrom, noPick, type Pick, toggle, typeOther } from "../lib/questions";
import type { OnDecide } from "../model/decide";

export function QuestionCard({
  item,
  questions,
  onDecide,
  asker,
}: {
  item: Extract<Item, { kind: "approval" }>;
  questions: Question[];
  onDecide: OnDecide;
  asker: string;
}) {
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const open = item.decision === null && !item.unanswered;
  const answers = answersFrom(questions, picks);
  const set = (q: Question, pick: Pick) => setPicks((p) => ({ ...p, [q.question]: pick }));
  return (
    <div className="approval question-card">
      <div className="approval-title">{questions.length > 1 ? `${asker} has ${questions.length} questions` : `${asker} has a question`}</div>
      {questions.map((q, qi) => {
        const pick = picks[q.question] ?? noPick;
        const given = item.answers?.[q.question];
        return (
          <div key={qi} className="question" role="group" aria-label={q.question}>
            <div className="question-head">
              {q.header && <span className="question-chip">{q.header}</span>}
              <span className="question-text">{q.question}</span>
            </div>
            {open ? (
              <>
                {q.options.length > 0 && (
                  <div className="question-options" role={q.multiSelect ? "group" : "radiogroup"} aria-label={q.question}>
                    {q.options.map((o) => (
                      <button
                        key={o.label}
                        type="button"
                        role={q.multiSelect ? "checkbox" : "radio"}
                        aria-checked={pick.labels.includes(o.label)}
                        className="question-option"
                        disabled={item.sending}
                        onClick={() => set(q, toggle(q, pick, o.label))}
                      >
                        <span className={`question-mark ${q.multiSelect ? "question-mark-box" : ""}`} aria-hidden="true" />
                        <span className="question-option-words">
                          <span className="question-option-label">{o.label}</span>
                          {o.description && <span className="muted small">{o.description}</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {q.other !== false && (
                  <input
                    className="field question-other"
                    type={q.secret ? "password" : "text"}
                    autoComplete="off"
                    placeholder={!q.options.length ? "Your answer" : q.multiSelect ? "Something else (optional)" : "Something else"}
                    aria-label={q.options.length ? `Something else: ${q.question}` : `Answer: ${q.question}`}
                    value={pick.other}
                    disabled={item.sending}
                    onChange={(e) => set(q, typeOther(q, pick, e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && answers && !item.sending) onDecide(item.requestId, "allow", answers);
                    }}
                  />
                )}
                {q.multiSelect && <div className="muted small">Choose any that apply.</div>}
              </>
            ) : (
              given && <div className="question-answer">{given}</div>
            )}
          </div>
        );
      })}
      {open ? (
        <div className="row">
          <button
            type="button"
            className="btn-primary"
            disabled={!answers || item.sending}
            onClick={() => answers && onDecide(item.requestId, "allow", answers)}
          >
            {questions.length > 1 ? "Send answers" : "Send answer"}
          </button>
          <button type="button" className="btn-text" disabled={item.sending} onClick={() => onDecide(item.requestId, "deny")}>
            Skip
          </button>
        </div>
      ) : (
        <div className="muted small">
          {item.decision === null
            ? "Not answered before the turn ended"
            : item.decision === "deny"
              ? "Skipped"
              : item.answers && Object.keys(item.answers).length
                ? "Answered"
                : "Sent without answers"}
        </div>
      )}
    </div>
  );
}
