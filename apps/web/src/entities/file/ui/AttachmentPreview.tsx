import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileLinks } from "@/entities/message/@x/file";
import { previewKind, saveFile } from "@/shared/lib";
import type { SessionImage } from "../lib/sessionImages";
import { FileBody } from "./FileBody";
import { ImageGallery } from "./ImageGallery";

export function AttachmentPreview({ name, image, load, onClose }: { name: string; image?: SessionImage; load(): Promise<string>; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [file, setFile] = useState<{ name: string; data: Uint8Array }>();
  const [imageUrl, setImageUrl] = useState<string>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let live = true;
    void load()
      .then(async (url) => {
        if (image) {
          if (live) setImageUrl(url);
          return;
        }
        const data = await fetch(url).then((response) => response.arrayBuffer());
        if (live) setFile({ name, data: new Uint8Array(data) });
      })
      .catch(() => {
        if (live) setError("The attachment could not be loaded.");
      });
    return () => {
      live = false;
    };
  }, [name, attempt, image?.key]);
  return createPortal(
    <dialog className={`modal attachment-preview file-view${image ? " image-attachment-preview" : ""}`} ref={dialog} aria-label={name} onClose={onClose}>
      <header className="modal-head">
        <h2 className="file-name" title={name}>
          {name}
        </h2>
        <span className="spacer" />
        {imageUrl && (
          <a className="btn" href={imageUrl} download={name}>
            Download
          </a>
        )}
        {file && (
          <button type="button" className="btn" onClick={() => saveFile(file.name, file.data)}>
            Download
          </button>
        )}
        <button type="button" className="btn-text" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      {image && imageUrl ? (
        <ImageGallery initial={image} />
      ) : file ? (
        <FileLinks.Provider value={null}>
          <FileBody file={file} kind={previewKind(file.name, file.data)} line={null} onOpen={async () => "This attachment does not include linked files."} />
        </FileLinks.Provider>
      ) : error ? (
        <div className="file-empty" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError("");
              retry((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <p className="file-loading muted" role="status">
          Opening {name}…
        </p>
      )}
    </dialog>,
    document.body,
  );
}
