import { useState } from "react";

const COLLAPSED_KEY = "yard.groups.collapsed";
export const SECTIONS_KEY = "yard.sidebar.collapsed";
export function useCollapsedGroups(key = COLLAPSED_KEY): [Set<string>, (name: string) => void] {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((n) => typeof n === "string") : []);
    } catch {
      return new Set();
    }
  });
  const toggle = (name: string) =>
    setCollapsed((was) => {
      const next = new Set(was);
      if (!next.delete(name)) next.add(name);
      localStorage.setItem(key, JSON.stringify([...next]));
      return next;
    });
  return [collapsed, toggle];
}
