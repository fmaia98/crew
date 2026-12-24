import type { ChangedFile } from "@/shared/api";

function DiffLines({ diff }: { diff: string }) {
  const lines = diff.replace(/\n$/, "").split("\n");
  return (
    <pre className="diff">
      {lines.map((line, i) => {
        const cls = line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
        return (
          <span key={i} className={`dl ${cls}`}>
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

export function FileDiff({ file }: { file: ChangedFile }) {
  return (
    <div className="card">
      <div className="card-head">
        <code>{file.path}</code>
      </div>
      {file.diff ? <DiffLines diff={file.diff} /> : <div className="muted small pad">No text diff.</div>}
    </div>
  );
}
