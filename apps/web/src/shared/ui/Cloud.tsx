import { Icon } from "./Icon";
import { CLOUD } from "./icons";

export const Cloud = ({ size = 14, label }: { size?: number; label?: string }) =>
  label ? (
    <svg
      className="cloud"
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={CLOUD} />
    </svg>
  ) : (
    <span className="cloud">
      <Icon d={CLOUD} size={size} />
    </span>
  );
