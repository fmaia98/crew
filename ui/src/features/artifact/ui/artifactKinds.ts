import type { ArtifactKind } from "@/shared/api";
import type { ArtifactRenderer } from "../model/types";
import { BoardCard, BoardView } from "./BoardArtifact";
import { DesignArtifactCard, DesignView } from "./DesignReview";
import { ImagesCard, ImagesView } from "./ImagesArtifact";
import { MarkdownArtifactView, MarkdownCard } from "./MarkdownArtifact";
import { MermaidCard, MermaidView } from "./MermaidArtifact";
import { TodoCard, TodoView } from "./TodoArtifact";

export const artifactKinds: Record<ArtifactKind, ArtifactRenderer> = {
  board: { label: "Board", icon: "M3 4h7v6H3zM14 14h7v6h-7zM10 7h7v7", Card: BoardCard, View: BoardView },
  mermaid: { label: "Mermaid", icon: "M5 3v18M19 3v18M5 8h14m0 8H5m10-12 4 4-4 4m-6 0-4 4 4 4", Card: MermaidCard, View: MermaidView },
  images: { label: "Images", icon: "M3 5h18v14H3zM3 17l5-5 4 4 4-5 5 6M9 9h.01", Card: ImagesCard, View: ImagesView },
  todo: { label: "Todo", icon: "m3 6 2 2 4-4m-6 10 2 2 4-4m3-5h9m-9 8h9", Card: TodoCard, View: TodoView },
  design: { label: "Design", icon: "M3 5h18v14H3zM3 9h18M9 9v10", Card: DesignArtifactCard, View: DesignView },
  markdown: { label: "Markdown", icon: "M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h8", Card: MarkdownCard, View: MarkdownArtifactView },
};
