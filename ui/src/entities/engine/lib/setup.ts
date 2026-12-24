import type { Engine, ModelInfo, Models, Permission } from "@/shared/api";
import { capitalize } from "@/shared/lib";
import { PERMISSIONS } from "../config/permissions";
import { modelLabel } from "./engines";

export const modelName = (models: Models, engine: Engine, id: string) => {
  const model = models[engine]?.find((m) => m.id === id) ?? { id, name: id };
  return engine === "opencode" ? modelLabel(model, true) : model.name;
};

export const setupSettings = (model: string, account: string, effort: string, permission: Permission | undefined) => ({
  model,
  effort,
  label: [model, account, capitalize(effort), (PERMISSIONS.find((p) => p.id === permission) ?? PERMISSIONS[0]).label].filter(Boolean).join(", "),
  full: permission === "full",
});

export function effortFor(model: ModelInfo | undefined, wanted: string): string {
  if (!model) return wanted;
  if (model.efforts.includes(wanted)) return wanted;
  return model.defaultEffort ?? model.efforts[0] ?? wanted;
}

export const STANDARD_SPEED = { id: "default", name: "Standard", description: "Default speed" };
