import type { State } from "@/entities/yard";
import { sendUpdateAction, useAppUpdate } from "../model/appUpdate";

export function Banners({ state, onDismiss }: { state: State; onDismiss(): void }) {
  const appUpdate = useAppUpdate();
  return (
    <>
      {!state.connected && <div className="banner">yardd is not reachable. Reconnecting.</div>}
      {state.error && (
        <div className="banner banner-error">
          <span>{state.error}</span>
          <button type="button" className="btn-text" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )}
      {state.notice && !state.error && (
        <div className="banner banner-notice">
          <span>{state.notice}</span>
          <button type="button" className="btn-text" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )}
      {appUpdate.update && (
        <div className="banner banner-notice app-update" role="status">
          <span>
            Crew {appUpdate.update.version} is {appUpdate.update.ready ? "ready" : "available"}.
          </span>
          <span className="app-update-actions">
            <button type="button" className="btn-text" onClick={() => sendUpdateAction("notes")}>
              What's new
            </button>
            <button type="button" className="btn-text" onClick={() => sendUpdateAction(appUpdate.update!.ready ? "restart" : "notes")}>
              {appUpdate.update.ready ? "Restart" : "Update"}
            </button>
            <button type="button" className="btn-text" onClick={appUpdate.dismiss}>
              Later
            </button>
          </span>
        </div>
      )}
    </>
  );
}
