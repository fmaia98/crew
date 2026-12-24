import type { Engine } from "@/shared/api";

export interface AccountActions {
  login(engine: Engine, account: string): void;
  add(engine: Engine, name: string): void;
  remove(id: string): void;
}
