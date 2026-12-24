import { isCustomColor } from "@/entities/agent";

export function CustomColour({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange(color: `#${string}`): void }) {
  return (
    <label className="btn btn-quiet">
      <input
        type="color"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          if (isCustomColor(event.target.value)) onChange(event.target.value);
        }}
      />
      Custom colour
    </label>
  );
}
