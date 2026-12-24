import { useEffect } from "react";
import type { Actions, State } from "@/entities/yard";
import { MenuButton } from "@/shared/ui";
import { useNewAgent } from "../model/useNewAgent";

export function NewAgentRedirect({ state, actions }: { state: State; actions: Actions }) {
  const fresh = useNewAgent(state, actions);
  useEffect(() => {
    if (state.connected) void fresh.make();
  }, [state.connected]);
  if (!fresh.error) return null;
  return (
    <div className="hosts automations agents">
      <header className="bar">
        <MenuButton />
        <h1>New mate</h1>
      </header>
      <div className="small automation-message" role="alert">
        {fresh.error}
      </div>
    </div>
  );
}
