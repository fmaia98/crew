import { useState } from "react";
import { fenceSegments, quoteSegments, splitComments } from "@/entities/draft";

function BubbleText({ text }: { text: string }) {
  const commented = splitComments(text);
  if (commented) {
    const rest = commented.text.replace(/^\n+/, "");
    return (
      <div className="bubble-parts">
        <ol className="bubble-comments" aria-label="Comments on parts of the answers">
          {commented.quotes.map((q, i) => (
            <li key={i} className="bubble-comment">
              {commented.quotes.length > 1 && (
                <span className="quote-card-number" aria-hidden="true">
                  {i + 1}
                </span>
              )}
              <blockquote className="bubble-quote">{q.text}</blockquote>
              {q.note && <div className="bubble-comment-note">{q.note}</div>}
            </li>
          ))}
        </ol>
        {rest && <BubbleText text={rest} />}
      </div>
    );
  }
  const blocks = fenceSegments(text);
  if (blocks.length === 1 && !blocks[0].code) return <QuotedText text={text} />;
  return (
    <div className="bubble-parts">
      {blocks.map((b, i) =>
        b.code ? (
          <pre key={i} className="bubble-code">
            {b.text}
          </pre>
        ) : (
          <QuotedText key={i} text={b.text} block />
        ),
      )}
    </div>
  );
}

function QuotedText({ text, block }: { text: string; block?: boolean }) {
  const parts = quoteSegments(text);
  if (parts.length === 1 && !parts[0].quote) return block ? <div>{text}</div> : text;
  return (
    <div className="bubble-parts">
      {parts.map((part, i) =>
        part.quote ? (
          <blockquote key={i} className="bubble-quote">
            {part.text}
          </blockquote>
        ) : (
          <div key={i}>{part.text}</div>
        ),
      )}
    </div>
  );
}

const FOLD_LINES = 12;

export function UserBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const lines = text.split("\n");
  if (lines.length <= FOLD_LINES)
    return (
      <div className="bubble">
        <BubbleText text={text} />
      </div>
    );
  return (
    <div className="bubble">
      <BubbleText text={expanded ? text : lines.slice(0, FOLD_LINES).join("\n")} />
      <button type="button" className="btn-text bubble-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show less" : `Show more (${lines.length - FOLD_LINES === 1 ? "1 line" : `${lines.length - FOLD_LINES} lines`})`}
      </button>
    </div>
  );
}
