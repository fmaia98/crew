export type OnDecide = (requestId: string, decision: "allow" | "allow_always" | "deny", answers?: Record<string, string>) => void;
