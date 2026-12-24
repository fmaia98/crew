import type { ConnectTarget, Service, ServiceSection } from "@/entities/connector";
import type { Actions, State } from "@/entities/yard";
import type { SessionMeta } from "@/shared/api";

export interface Ask {
  session: SessionMeta;
  requestId: string;
  id: string;
  name: string;
}

export interface Flow {
  service: Service;
  section: ServiceSection;
  targets: ConnectTarget[];
  phase: "pick" | "run" | "done";
  at: number;
  step?: "add" | "auth";
  skipped: string[];
}

export interface FlowProps {
  flow?: Flow;
  state: State;
  actions: Actions;
  host: string;
  onPick(key: string): void;
  onContinue(): void;
  onRetry(): void;
  onSkip(): void;
  onClose(): void;
}
