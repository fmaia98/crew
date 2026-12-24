import { createContext, useEffect, useRef, useState } from "react";
import type { Actions } from "@/entities/yard/@x/file";
import { imageMime } from "@/shared/lib";
import type { SessionImage } from "../lib/sessionImages";

interface ImageSession {
  id: string;
  engine: string;
  images: SessionImage[];
  actions: Actions;
}

export const SessionImages = createContext<ImageSession | null>(null);

type Picture = { image?: HTMLImageElement; error?: string };

export function usePicture(
  asset: SessionImage | undefined,
  initial: { key: string; data: Uint8Array } | undefined,
  session: ImageSession | null,
  attempt = 0,
): Picture {
  const key = asset?.key;
  const identity = `${key ?? ""}:${attempt}`;
  const [state, setState] = useState<{ identity: string; value: Picture }>();
  const sessionId = session?.id;
  const actions = session?.actions;
  const selectedBytes = key === initial?.key ? initial?.data : undefined;
  useEffect(() => {
    if (!asset) return;
    let alive = true;
    let url: string | undefined;
    const image = new Image();
    void (async () => {
      try {
        if ("attachment" in asset) {
          if (!actions || !sessionId) throw new Error("This attachment is unavailable.");
          image.src = await actions.attachmentUrl(sessionId, asset.attachment);
        } else {
          let data = selectedBytes;
          if (!data) {
            if (!actions || !sessionId) throw new Error("This image is unavailable.");
            const reply = await actions.readFile(sessionId, asset.path);
            if ("error" in reply) throw new Error(reply.error);
            data = reply.data;
          }
          if (!alive) return;
          url = URL.createObjectURL(new Blob([data as BlobPart], { type: imageMime(asset.name) ?? "application/octet-stream" }));
          image.src = url;
        }
        await image.decode();
        if (alive) setState({ identity, value: { image } });
      } catch (error) {
        if (alive) setState({ identity, value: { error: error instanceof Error ? error.message : "The image could not be opened." } });
      }
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [identity, sessionId, actions, selectedBytes]);
  return state?.identity === identity ? state.value : {};
}

export function Thumbnail({ asset, session, initial }: { asset: SessionImage; session: ImageSession | null; initial?: { key: string; data: Uint8Array } }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    });
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const { image } = usePicture(visible ? asset : undefined, initial, session);
  return (
    <span className="image-thumb" ref={frame}>
      {image && <img src={image.src} alt="" draggable={false} />}
    </span>
  );
}
