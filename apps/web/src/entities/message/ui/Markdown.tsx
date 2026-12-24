import { Fragment, type ReactNode, useContext, useState } from "react";
import { PR_URL_SOURCE, PrLink, prLink, shortLabel } from "@/entities/pull-request/@x/message";
import { mentionName, mentionParts } from "@/entities/slack/@x/message";
import { fileTarget } from "@/shared/lib";
import { CopyBlock, FILE, Icon } from "@/shared/ui";
import { blockSegments, fencedBlocks, type MdTable } from "../lib/markdown";
import { WEB_URL, webHref } from "../lib/webHref";
import { FileLinks } from "../model/fileLinks";
import { MermaidDiagram } from "./MermaidDiagram";

const INLINE = new RegExp(`(${[/\[`?[^\]`]+`?\]\([^)]+\)/.source, /`[^`]+`/.source, /\*\*[^*]+\*\*/.source, PR_URL_SOURCE, WEB_URL.source].join("|")})`, "gi");

function FileLink({ path, label }: { path: string; label: string }) {
  const open = useContext(FileLinks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <code>{label}</code>;
  return (
    <>
      <button
        type="button"
        className="file-link"
        title={`Open ${path}`}
        aria-busy={busy || undefined}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError(null);
          setError(await open(path));
          setBusy(false);
        }}
      >
        <Icon d={FILE} size={12} />
        {label}
      </button>
      {error && (
        <span className="file-link-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

function mentions(text: string, names: Record<string, string>): ReactNode[] {
  return mentionParts(text).map((part, i) =>
    "text" in part ? (
      <Fragment key={i}>{part.text}</Fragment>
    ) : (
      <span key={i} className="slack-mention" title={names[part.id] ? undefined : `A Slack member (${part.id})`}>
        {`@${mentionName(part.id, part.label, names)}`}
      </span>
    ),
  );
}

function inline(text: string, names?: Record<string, string>): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return names ? mentions(part, names) : part;
    const link = part.match(/^\[`?([^\]`]+)`?\]\(([^)]+)\)$/);
    const destination = link?.[2] ?? part.replace(/[.,;:!?]+$/, "");
    const href = webHref(destination);
    if (href) {
      const pull = prLink(href);
      const label = link?.[1] ?? (pull ? shortLabel(pull) : destination);
      return (
        <Fragment key={i}>
          {pull ? (
            <PrLink href={href}>{label}</PrLink>
          ) : (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          )}
          {!link && part.slice(destination.length)}
        </Fragment>
      );
    }
    const file = link && fileTarget(link[2]);
    if (file) return <FileLink key={i} path={file} label={link[1]} />;
    if (link) return <code key={i}>{link[1]}</code>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i}>{inline(part.slice(2, -2), names)}</strong>;
    return part;
  });
}

function MdTableView({ table }: { table: MdTable }) {
  const cls = (k: number) => (table.align[k] ? `align-${table.align[k]}` : undefined);
  return (
    <div className="md-table">
      <table>
        <thead>
          <tr>
            {table.header.map((c, k) => (
              <th key={k} className={cls(k)}>
                {inline(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((c, k) => (
                <td key={k} className={cls(k)}>
                  {inline(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Markdown({ text, quotable, names }: { text: string; quotable?: boolean; names?: Record<string, string> }) {
  const blocks = fencedBlocks(text);
  return (
    <div className="prose" data-quotable={quotable ? "" : undefined}>
      {blocks.map((block, i) => {
        if (block.kind === "code") {
          if (block.language === "mermaid") return <MermaidDiagram key={i} source={block.body} complete={block.complete} />;
          return <CopyBlock key={i} text={block.body} className="code" label="Copy code" />;
        }
        return block.text
          .split(/\n{2,}/)
          .filter((p) => p.trim())
          .map((para, j) => {
            const lines = para.replace(/^\n+|\n+$/g, "").split("\n");
            return blockSegments(lines).map((seg, s) => {
              const key = `${i}-${j}-${s}`;
              switch (seg.kind) {
                case "table":
                  return <MdTableView key={key} table={seg.table} />;
                case "heading":
                  return (
                    <h3 key={key} data-level={seg.level}>
                      {inline(seg.text, names)}
                    </h3>
                  );
                case "quote":
                  return (
                    <blockquote key={key}>
                      {seg.lines.map((l, k) => (
                        <span key={k}>
                          {k > 0 && <br />}
                          {inline(l, names)}
                        </span>
                      ))}
                    </blockquote>
                  );
                case "ul":
                case "ol": {
                  const List = seg.kind;
                  return (
                    <List key={key} start={seg.kind === "ol" ? seg.start : undefined}>
                      {seg.items.map((item, k) => (
                        <li key={k}>{inline(item, names)}</li>
                      ))}
                    </List>
                  );
                }
                default:
                  return (
                    <p key={key}>
                      {seg.lines.map((l, k) => (
                        <span key={k}>
                          {k > 0 && <br />}
                          {inline(l, names)}
                        </span>
                      ))}
                    </p>
                  );
              }
            });
          });
      })}
    </div>
  );
}
