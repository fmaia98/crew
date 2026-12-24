import { BRAND_MARKS } from "../config/connectorBrands";
import type { Service } from "../lib/connectors";

export function ServiceTile({ service, size = "lg" }: { service: Pick<Service, "name" | "brand" | "id">; size?: "sm" | "md" | "lg" | "xl" }) {
  const mark = service.brand ? BRAND_MARKS[service.brand] : undefined;
  if (!mark) {
    const tint = [...service.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 8, 0);
    return (
      <span className={`cx-tile cx-tile-${size} cx-tile-letter cx-tint-${tint}`} aria-hidden="true">
        {(service.name.match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase()}
      </span>
    );
  }
  return (
    <span className={`cx-tile cx-tile-${size} cx-brand-${service.brand}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d={mark} />
      </svg>
    </span>
  );
}
