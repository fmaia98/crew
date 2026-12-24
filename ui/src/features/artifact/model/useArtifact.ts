import { useEffect, useState } from "react";
import type { Actions } from "@/entities/yard";
import type { Artifact, ArtifactRef } from "@/shared/api";

type ArtifactLoad = { artifact?: Artifact; error?: string };

export function useArtifact(reference: ArtifactRef, actions: Actions, retry = 0): ArtifactLoad {
  const { sessionId, id, revision } = reference;
  const identity = JSON.stringify([sessionId, id]);
  const key = JSON.stringify([identity, revision, retry]);
  const [result, setResult] = useState<{ identity: string; key: string; value: ArtifactLoad }>();
  useEffect(() => {
    let current = true;
    void actions.loadArtifact(sessionId, id, { revision }).then((value) => {
      if (current) setResult({ identity, key, value });
    });
    return () => {
      current = false;
    };
  }, [actions, sessionId, id, revision, identity, key]);
  if (result?.key === key) return result.value;
  return result?.identity === identity && result.value.artifact ? { artifact: result.value.artifact } : {};
}
