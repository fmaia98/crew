import { createContext } from "react";

export const FileLinks = createContext<((path: string) => Promise<string | null>) | null>(null);
