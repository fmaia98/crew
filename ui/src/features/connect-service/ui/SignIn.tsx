import { useState } from "react";
import type { McpAuthState } from "@/shared/api";
import { Icon, OUT } from "@/shared/ui";

const pageOnLoopback = () => ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

export function SignIn({
  auth,
  name,
  host,
  hostLabel,
  onPaste,
  onClose,
}: {
  auth: McpAuthState;
  name: string;
  host: string;
  hostLabel: string;
  onPaste(url: string): void;
  onClose(): void;
}) {
  const [url, setUrl] = useState("");
  return (
    <>
      <span>
        {auth.paste
          ? host === "local" && pageOnLoopback()
            ? `Approve Crew on ${name}’s page. It finishes by itself; if it ends on a page that does not load, paste that page’s address here.`
            : `Approve Crew on ${name}’s page. Your browser then ends on a page that does not load: it is on ${hostLabel}, not this computer. Paste that page’s address here.`
          : `Connect it on ${name}’s page. This updates by itself once it is connected.`}
      </span>
      {auth.paste && (
        <form
          className="cx-paste connector-paste"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onPaste(url.trim());
          }}
        >
          <input
            className="field"
            aria-label="Address of the page that did not load"
            placeholder="http://localhost:…/callback?code=…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button type="submit" className="btn btn-small" disabled={!url.trim()}>
            Finish
          </button>
        </form>
      )}
      <div className="cx-flow-actions">
        <a className="btn-primary btn-small" href={auth.url} target="_blank" rel="noreferrer">
          Open the sign-in page <Icon d={OUT} size={11} />
        </a>
        <button type="button" className="btn-text btn-small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </>
  );
}
