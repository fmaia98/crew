import { createContext, useContext } from "react";
import { Icon } from "./Icon";
import { CHEVRON_RIGHT, MENU } from "./icons";

export const DrawerContext = createContext<{ open: boolean; show(trigger: HTMLButtonElement): void }>({ open: false, show: () => {} });

export function MenuButton() {
  const { open, show } = useContext(DrawerContext);
  return (
    <div className="bar-lead">
      <button
        type="button"
        className="btn-icon menu-button"
        aria-label="Open sessions"
        aria-controls="sidebar"
        aria-expanded={open}
        onClick={(event) => show(event.currentTarget)}
      >
        <Icon d={MENU} size={18} />
      </button>
      <HistoryControls />
    </div>
  );
}

export const HistoryContext = createContext<{ back: boolean; forward: boolean }>({ back: false, forward: false });

export function HistoryControls() {
  const navigation = useContext(HistoryContext);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <nav className="history-controls history-bar" aria-label="Navigation history">
      <button
        type="button"
        className="btn-icon"
        aria-label="Go back"
        title={`Go back (${mac ? "⌘[" : "Ctrl ["})`}
        aria-keyshortcuts={mac ? "Meta+[" : "Control+["}
        disabled={!navigation.back}
        onClick={() => history.back()}
      >
        <Icon d="M15 6l-6 6 6 6" size={16} />
      </button>
      <button
        type="button"
        className="btn-icon"
        aria-label="Go forward"
        title={`Go forward (${mac ? "⌘]" : "Ctrl ]"})`}
        aria-keyshortcuts={mac ? "Meta+]" : "Control+]"}
        disabled={!navigation.forward}
        onClick={() => history.forward()}
      >
        <Icon d={CHEVRON_RIGHT} size={16} />
      </button>
    </nav>
  );
}
