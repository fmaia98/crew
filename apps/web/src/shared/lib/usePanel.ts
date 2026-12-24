import { useState } from "react";

export function usePanelCollapsed(key: string): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  });
  const set = (value: boolean) => {
    setCollapsed(value);
    try {
      localStorage.setItem(key, String(value));
    } catch {}
  };
  return [collapsed, set];
}

export function useWidth(key: string, initial: number): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return saved > 0 ? saved : initial;
    } catch {
      return initial;
    }
  });
  const set = (w: number) => {
    setWidth(w);
    try {
      localStorage.setItem(key, String(Math.round(w)));
    } catch {}
  };
  return [width, set];
}
