import { useState } from "react";
import { initials } from "@/entities/slack";
import type { SlackConversation } from "@/shared/api";

const pictured = (src: string | undefined) => (src && /^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(src) ? src : undefined);

export function SlackFace({ name, src, className = "" }: { name: string; src?: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const url = pictured(src);
  if (url && broken !== url)
    return (
      <img className={`slack-face slack-face-img ${className}`} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(url)} />
    );
  return (
    <span className={`slack-face ${className}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function ConversationFace({ c }: { c: SlackConversation }) {
  if (c.kind === "im") return <SlackFace name={c.name} src={c.face} />;
  return (
    <span className={`slack-face slack-face-${c.kind}`} aria-hidden="true">
      {c.kind === "mpim" ? c.name.split(",").length + 1 : "#"}
    </span>
  );
}
