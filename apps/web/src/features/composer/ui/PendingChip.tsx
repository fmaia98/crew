import { useState } from "react";
import { humanSize } from "@/shared/lib";
import { CLOSE, FILE, Icon } from "@/shared/ui";
import type { PendingFile } from "../model/draft";

export function PendingChip({ file, onRemove }: { file: PendingFile; onRemove(): void }) {
  const [broken, setBroken] = useState(false);
  const { state } = file;
  return (
    <div className={`attachment attachment-${state}`} title={file.error ?? file.name}>
      {file.preview && !broken ? (
        <img className="attachment-thumb" src={file.preview} alt="" onError={() => setBroken(true)} />
      ) : (
        <span className="attachment-icon">
          <Icon d={FILE} size={16} />
        </span>
      )}
      <span className="attachment-text">
        <span className="attachment-name">{file.name || "file"}</span>
        <span className="attachment-meta">
          {state === "error" ? file.error : state === "uploading" ? `${humanSize(file.size)} · uploading` : humanSize(file.size)}
        </span>
      </span>
      <button type="button" className="attachment-remove" aria-label={`Remove ${file.name}`} onClick={onRemove}>
        <Icon d={CLOSE} size={12} />
      </button>
    </div>
  );
}
