import type { Engine } from "@/shared/api";

export interface Choice {
  engine: Engine;
  model: string;
  effort: string;
}
