import { useContext, useEffect, useState } from "react";
import { AttachmentPreview, attachedImage, SessionImages } from "@/entities/file";
import type { Attachment } from "@/shared/api";
import { humanSize, isInlineImage } from "@/shared/lib";
import { FILE, Icon } from "@/shared/ui";

export function SentAttachment({ attachment: a, load }: { attachment: Attachment; load(a: Attachment): Promise<string> }) {
  const image = isInlineImage(a.mime);
  const gallery = useContext(SessionImages);
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!image) return;
    let live = true;
    load(a).then(
      (u) => {
        if (live) setUrl(u);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [a.id, image]);
  return (
    <>
      <button
        type="button"
        className={`btn-quiet ${url ? "sent-image" : "attachment attachment-ready"}`}
        aria-label={`Open ${a.name}`}
        title={a.name}
        onClick={() => setOpen(true)}
      >
        {url ? (
          <img src={url} alt={a.name} />
        ) : (
          <>
            <span className="attachment-icon">
              <Icon d={FILE} size={16} />
            </span>
            <span className="attachment-text">
              <span className="attachment-name">{a.name}</span>
              <span className="attachment-meta">{humanSize(a.size)}</span>
            </span>
          </>
        )}
      </button>
      {open && (
        <AttachmentPreview
          key={a.id}
          name={a.name}
          image={image && gallery ? attachedImage(a) : undefined}
          load={() => load(a)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
