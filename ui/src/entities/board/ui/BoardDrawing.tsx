import "./board.css";
import type { BoardLayout } from "../lib/layout";
import type { RoutedEdge } from "../lib/routing";
import type { BoardPoint } from "../model/board";
import type { Rect } from "../model/placement";

function hash(id: string): number {
  let seed = 0;
  for (const ch of id) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0;
  return seed >>> 0;
}

function sketchBox({ x, y, width, height }: Rect, id: string) {
  const seed = hash(id);
  const tilt = seed & 1 ? 1.4 : -1.4;
  const radius = 6 + (seed % 5);
  const right = x + width;
  const bottom = y + height;
  return [
    `M ${x + radius} ${y}`,
    `Q ${x + width * 0.56} ${y + tilt} ${right - radius} ${y - tilt / 2}`,
    `Q ${right + tilt} ${y} ${right} ${y + radius}`,
    `Q ${right + tilt * 1.5} ${y + height / 2} ${right - tilt} ${bottom - radius}`,
    `Q ${right} ${bottom + tilt} ${right - radius} ${bottom}`,
    `Q ${x + width * 0.42} ${bottom + tilt} ${x + radius} ${bottom - tilt}`,
    `Q ${x - tilt} ${bottom} ${x} ${bottom - radius}`,
    `Q ${x - tilt * 1.5} ${y + height * 0.56} ${x + tilt} ${y + radius}`,
    `Q ${x} ${y - tilt} ${x + radius} ${y} Z`,
  ].join(" ");
}

function edgePath(points: BoardPoint[], sketch: boolean) {
  if (!points.length) return "";
  const path = [`M ${points[0].x} ${points[0].y}`];
  for (const [i, point] of points.slice(1).entries()) {
    const prev = points[i];
    const dx = point.x - prev.x;
    const dy = point.y - prev.y;
    const bow = sketch ? Math.min(1.5, Math.hypot(dx, dy) / 24) : 0;
    path.push(`Q ${(point.x + prev.x) / 2 + Math.sign(dy) * bow} ${(point.y + prev.y) / 2 - Math.sign(dx) * bow} ${point.x} ${point.y}`);
  }
  return path.join(" ");
}

function arrow(tip: BoardPoint, previous: BoardPoint) {
  const dx = tip.x - previous.x;
  const dy = tip.y - previous.y;
  const length = Math.hypot(dx, dy);
  if (!length) return "";
  const x = dx / length;
  const y = dy / length;
  return `M ${tip.x - 8 * x + 4 * y} ${tip.y - 8 * y - 4 * x} L ${tip.x} ${tip.y} L ${tip.x - 8 * x - 4 * y} ${tip.y - 8 * y + 4 * x} Z`;
}

function Edge({ route, sketch, names }: { route: RoutedEdge; sketch: boolean; names: Map<string, string> }) {
  const { edge, points } = route;
  if (points.length < 2) return null;
  return (
    <g className="board-edge">
      <title>
        {names.get(edge.from)} {edge.direction === "both" ? "↔" : "→"} {names.get(edge.to)}
        {edge.label ? ` · ${edge.label}` : ""}
      </title>
      <path d={edgePath(points, sketch)} className="board-edge-line" data-style={edge.style ?? "solid"} />
      <path className="board-edge-arrow" d={arrow(points.at(-1)!, points.at(-2)!)} />
      {edge.direction === "both" && <path className="board-edge-arrow" d={arrow(points[0], points[1])} />}
    </g>
  );
}

export function BoardDrawing({
  layout,
  title,
  style = "sketch",
  viewport,
  selection,
  offset,
  strokes,
  draftStroke,
  onSelect,
  changes,
}: {
  layout: BoardLayout;
  title: string;
  style?: "sketch" | "clean";
  viewport?: Rect;
  selection?: string;
  offset?: BoardPoint;
  strokes?: { points: BoardPoint[] }[];
  draftStroke?: BoardPoint[];
  onSelect?(id: string): void;
  changes?: ReadonlyMap<string, "added" | "changed">;
}) {
  if (!viewport && !layout.nodes.length) return <p className="board-empty">This board is empty.</p>;
  const { x, y, width, height } = viewport ?? layout.bounds;
  const sketch = style === "sketch";
  const names = new Map(layout.nodes.map(({ node }) => [node.id, node.label]));
  return (
    <svg
      className="board-drawing"
      data-style={style}
      viewBox={`${x} ${y} ${width} ${height}`}
      width={viewport ? "100%" : width}
      height={viewport ? "100%" : height}
      role="group"
      aria-label={title}
    >
      {layout.groups.map((group) => (
        <g className="board-group" key={group.id}>
          <title>{group.label}</title>
          {sketch ? <path d={sketchBox(group, group.id)} /> : <rect x={group.x} y={group.y} width={group.width} height={group.height} rx={8} />}
          <text x={group.x + group.width - 12} y={group.y + group.height - 10} textAnchor="end">
            {group.label.length > 28 ? `${group.label.slice(0, 27)}…` : group.label}
          </text>
        </g>
      ))}
      {layout.edges.map((route) => (
        <Edge key={route.edge.id} route={route} sketch={sketch} names={names} />
      ))}
      {layout.nodes.map((item) => {
        const { x, y, width, height, node, isolated, prominent } = item;
        const selected = node.id === selection;
        return (
          <g
            className="board-node"
            data-kind={node.kind ?? "service"}
            data-isolated={isolated}
            data-prominent={prominent}
            key={node.id}
            data-node-id={node.id}
            data-change={changes?.get(node.id)}
            data-selected={selected}
            transform={selected && offset ? `translate(${offset.x} ${offset.y})` : undefined}
            role={onSelect ? "button" : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={onSelect ? node.label : undefined}
            aria-pressed={onSelect ? selected : undefined}
            onKeyDown={(event) => {
              if (!onSelect || !["Enter", " "].includes(event.key)) return;
              event.preventDefault();
              onSelect(node.id);
            }}
          >
            <title>
              {node.label}
              {node.note ? ` · ${node.note}` : ""}
            </title>
            {sketch ? (
              <path className="board-node-shape" d={sketchBox(item, node.id)} />
            ) : (
              <rect className="board-node-shape" x={x} y={y} width={width} height={height} rx={5} />
            )}
            <foreignObject x={x + 8} y={y + 6} width={width - 16} height={height - 12}>
              <div className="board-node-text">
                <span className="board-node-label">{node.label}</span>
                {node.note && <span className="board-node-note">{node.note}</span>}
              </div>
            </foreignObject>
          </g>
        );
      })}
      {strokes?.map(({ points }, index) => (
        <polyline key={index} className="board-stroke" points={points.map((point) => `${point.x},${point.y}`).join(" ")} />
      ))}
      {draftStroke && <polyline className="board-stroke" points={draftStroke.map((point) => `${point.x},${point.y}`).join(" ")} />}
      {layout.edges.map(
        ({ edge, label }) =>
          label && (
            <foreignObject key={edge.id} x={label.x} y={label.y} width={label.width} height={label.height}>
              <span className="board-edge-label" title={edge.label}>
                {edge.label}
              </span>
            </foreignObject>
          ),
      )}
    </svg>
  );
}
