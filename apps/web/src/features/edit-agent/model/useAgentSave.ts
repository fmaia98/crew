import { useEffect, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { Agent } from "@/shared/api";

export function useAgentSave(actions: Actions, id: string | undefined) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [id]);
  const save = async (patch: Partial<Agent>): Promise<string | null> => {
    if (!id) return null;
    setError(null);
    const r = await actions.saveAgent({ id, ...patch });
    if (r.error) setError(r.error);
    return r.error ?? null;
  };
  return { save, error };
}
