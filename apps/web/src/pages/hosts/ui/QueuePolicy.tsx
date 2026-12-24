import type { Host } from "@/shared/api";

const gbLimit = (bytes: number) => String(Number((bytes / 1024 ** 3).toFixed(1)));

export function QueuePolicy({ host }: { host: Host }) {
  const limits = host.limits;
  if (!limits) return null;
  const cpu = limits.cpuBusyPercent == null ? `load is above ${host.cores}` : `CPU is at least ${limits.cpuBusyPercent}% busy`;
  return (
    <p className="muted small">
      {limits.forced
        ? "New sessions are queued: pressure is forced on (YARD_FORCE_PRESSURE=1)."
        : limits.minFreeBytes > 0
          ? `New sessions are queued while ${cpu} or less than ${gbLimit(limits.minFreeBytes)} GB of memory is free.`
          : `New sessions are queued while ${cpu}.`}
    </p>
  );
}
