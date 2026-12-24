import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Board, BoardDrawing, type BoardLayout, layoutBoard } from "@/entities/board";
import type { Artifact, ArtifactRef } from "@/shared/api";
import type { ArtifactViewProps } from "../model/types";
import { BoardEditor } from "./BoardEditor";

function boardOf(artifact: Artifact | undefined): Board | undefined {
  const data = artifact?.data;
  if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) return undefined;
  return data as Board;
}

function useBoardLayout(artifact: Artifact) {
  const key = JSON.stringify([artifact.sessionId, artifact.id]);
  const previous = useRef<{ key: string; layout: BoardLayout } | undefined>(undefined);
  const layout = useMemo(() => {
    const board = boardOf(artifact);
    if (!board) return undefined;
    return layoutBoard(board, previous.current?.key === key ? previous.current.layout : undefined);
  }, [artifact.data, key]);
  useLayoutEffect(() => {
    previous.current = layout && { key, layout };
  }, [key, layout]);
  return layout;
}

export function BoardCard({ artifact }: { artifact: Artifact }) {
  const layout = useBoardLayout(artifact);
  if (!layout?.nodes.length) return null;
  return (
    <div className="board-card-preview" aria-hidden="true">
      <BoardDrawing layout={layout} title={artifact.title} />
    </div>
  );
}

function useVersion(actions: ArtifactViewProps["actions"], reference?: ArtifactRef) {
  const [result, setResult] = useState<{ artifact?: Artifact; error?: string; revision: number }>();
  const { sessionId, id, revision } = reference ?? {};
  useEffect(() => {
    if (!sessionId || !id || revision == null) return;
    let active = true;
    void actions.loadArtifact(sessionId, id, { revision }).then((value) => {
      if (active) setResult({ ...value, revision });
    });
    return () => {
      active = false;
    };
  }, [actions, sessionId, id, revision]);
  return result?.revision === revision ? result : undefined;
}

function nodeChanges(board: Board | undefined, baseline: Board | undefined) {
  const changes = new Map<string, "added" | "changed">();
  if (!board || !baseline) return changes;
  const oldNodes = new Map(baseline.nodes.map((node) => [node.id, node]));
  const oldPins = new Map(baseline.positions?.map((pin) => [pin.id, pin]));
  const newPins = new Map(board.positions?.map((pin) => [pin.id, pin]));
  for (const node of board.nodes) {
    const old = oldNodes.get(node.id);
    if (!old) changes.set(node.id, "added");
    else if (
      old.label !== node.label ||
      old.kind !== node.kind ||
      old.group !== node.group ||
      old.note !== node.note ||
      oldPins.get(node.id)?.x !== newPins.get(node.id)?.x ||
      oldPins.get(node.id)?.y !== newPins.get(node.id)?.y
    ) {
      changes.set(node.id, "changed");
    }
  }
  return changes;
}

export function BoardView({ artifact, edit, actions, previous = [], activity }: ArtifactViewProps) {
  const [selected, setSelected] = useState<number>();
  const versions = previous.filter((ref) => ref.revision < artifact.revision);
  const chosen = versions.find((ref) => ref.revision === selected);
  const index = chosen ? versions.indexOf(chosen) : versions.length;
  const result = useVersion(actions, chosen);
  const baseline = useVersion(actions, versions[index - 1]);
  const shown = chosen ? result?.artifact : artifact;
  const board = boardOf(shown);
  const liveLayout = useBoardLayout(artifact);
  const historicalLayout = useMemo(() => {
    const old = boardOf(result?.artifact);
    return old && layoutBoard(old);
  }, [result?.artifact]);
  const layout = chosen ? historicalLayout : liveLayout;
  const changes = useMemo(() => nodeChanges(board, boardOf(baseline?.artifact)), [board, baseline?.artifact]);
  const added = [...changes.values()].filter((change) => change === "added").length;
  const current = chosen ?? artifact;
  return (
    <div className="board-artifact">
      {activity && !chosen && (
        <div className="board-activity" role="status">
          {activity}
        </div>
      )}
      {board && shown && layout ? (
        <BoardEditor
          key={chosen?.revision ?? "latest"}
          board={board}
          layout={layout}
          artifact={shown}
          edit={edit}
          actions={actions}
          readOnly={!!chosen}
          changes={changes}
        />
      ) : (
        <p className="board-empty" role={result?.error ? "alert" : "status"}>
          {result?.error ?? (chosen && !result ? "Loading board version…" : "This board has no graph to display.")}
        </p>
      )}
      {versions.length > 0 && (
        <div className="board-versions">
          <label htmlFor="board-version">{current.turn == null ? `Version ${current.revision}` : `Turn ${current.turn}`}</label>
          <input
            id="board-version"
            type="range"
            min={0}
            max={versions.length}
            value={index}
            aria-label="Board version"
            aria-valuetext={current.turn == null ? `Version ${current.revision}` : `Turn ${current.turn}`}
            onChange={(event) => setSelected(versions[Number(event.target.value)]?.revision)}
          />
          {added > 0 && <span className="board-added">{added} new</span>}
          {changes.size > added && <span className="board-changed">{changes.size - added} changed</span>}
          {chosen && (
            <button className="btn btn-small" type="button" onClick={() => setSelected(undefined)}>
              Latest
            </button>
          )}
        </div>
      )}
    </div>
  );
}
