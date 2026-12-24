import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import data from "../../verify/fixtures/crew-board.json";
import "../src/app/styles/styles.css";
import { type Board, BoardDrawing, layoutBoard } from "@/entities/board";
import "./board-preview.css";

const sample = data as Board;
const crew = layoutBoard(sample);
const empty = layoutBoard({ nodes: [], edges: [] });
const long = layoutBoard({
  ...sample,
  nodes: sample.nodes.map((node) =>
    node.id === "yardd"
      ? {
          ...node,
          label: "Console and event server for multiple local and remote development sessions",
          note: "Persistent state, resumable sessions, terminal streaming and host telemetry",
        }
      : node,
  ),
});

function Preview() {
  const [style, setStyle] = useState<"sketch" | "clean">("sketch");
  const [example, setExample] = useState("crew");
  const canvas = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const area = canvas.current!;
    area.scrollLeft = (area.scrollWidth - area.clientWidth) / 2;
  }, [example]);
  return (
    <main className="board-preview">
      <header>
        <h1>Crew architecture</h1>
        <div role="group" aria-label="Drawing style">
          <button type="button" className="btn" aria-pressed={style === "sketch"} onClick={() => setStyle("sketch")}>
            Sketch
          </button>
          <button type="button" className="btn" aria-pressed={style === "clean"} onClick={() => setStyle("clean")}>
            Clean
          </button>
        </div>
      </header>
      <div className="board-preview-canvas" tabIndex={0} ref={canvas}>
        <BoardDrawing layout={example === "empty" ? empty : example === "long" ? long : crew} title="Crew architecture diagram" style={style} />
      </div>
      <label>
        Example
        <select value={example} onChange={(event) => setExample(event.currentTarget.value)}>
          <option value="crew">Crew</option>
          <option value="empty">Empty</option>
          <option value="long">Long labels</option>
        </select>
      </label>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
