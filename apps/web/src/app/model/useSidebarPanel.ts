import { useEffect, useMemo, useRef, useState } from "react";
import { NARROW } from "@/shared/config";
import { useEscape, useMedia, usePanelCollapsed, useWidth } from "@/shared/lib";

export const SIDEBAR_W = 248;

export function useSidebarPanel(where: string, errorCount: number) {
  const [sidebarW, setSidebarW] = useWidth("yard.sidebarWidth", SIDEBAR_W);
  const [sidebarCollapsed, setSidebarCollapsed] = usePanelCollapsed("yard.sidebarCollapsed");
  const narrow = useMedia(NARROW);
  const sidebarHidden = !narrow && sidebarCollapsed;
  const sidebarCollapseLabel = narrow ? "Close sessions" : "Collapse sessions sidebar";
  const sidebarExpandButton = useRef<HTMLButtonElement>(null);
  const sidebarCollapseButton = useRef<HTMLButtonElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = () => {
    setDrawer(false);
    requestAnimationFrame(() => drawerTrigger.current?.focus({ preventScroll: true }));
  };
  const toggleSidebar = () => {
    const nextButton = sidebarCollapsed ? sidebarCollapseButton : sidebarExpandButton;
    setSidebarCollapsed(!sidebarCollapsed);
    requestAnimationFrame(() => nextButton.current?.focus({ preventScroll: true }));
  };
  useEscape(drawer, closeDrawer);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const onChange = () => setDrawer(false);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => setDrawer(false), [where]);
  const errorsSeen = useRef(errorCount);
  useEffect(() => {
    if (errorCount === errorsSeen.current) return;
    errorsSeen.current = errorCount;
    if (drawer) closeDrawer();
  }, [errorCount]);
  const drawerCtx = useMemo(
    () => ({
      open: drawer,
      show: (trigger: HTMLButtonElement) => {
        drawerTrigger.current = trigger;
        setDrawer(true);
      },
    }),
    [drawer],
  );
  return {
    sidebarW,
    setSidebarW,
    sidebarHidden,
    narrow,
    collapseLabel: sidebarCollapseLabel,
    expandButton: sidebarExpandButton,
    collapseButton: sidebarCollapseButton,
    toggleSidebar,
    drawer,
    drawerCtx,
    closeDrawer,
    hideDrawer: () => setDrawer(false),
  };
}
