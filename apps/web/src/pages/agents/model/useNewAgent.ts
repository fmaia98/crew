import { useState } from "react";
import { loadChoice } from "@/entities/engine";
import { type Actions, modelsOn, type State } from "@/entities/yard";

export function useNewAgent(state: State, actions: Actions) {
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setMaking(true);
    setError(null);
    const c = loadChoice(modelsOn(state, "local"));
    const r = await actions.newAgent({ engine: c.engine, model: c.model, effort: c.effort });
    setMaking(false);
    if (r.error) setError(r.error);
  };
  return { making, error, make };
}
