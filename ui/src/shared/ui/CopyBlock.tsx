import { CopyButton } from "./CopyButton";

export function CopyBlock({ text, className, label = "Copy" }: { text: string; className: string; label?: string }) {
  return (
    <div className={`copy-block ${className}-block`}>
      <pre className={className}>{text}</pre>
      <CopyButton text={text} label={label} className="copy-corner" />
    </div>
  );
}
