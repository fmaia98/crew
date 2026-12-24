import type { Host, PressureEpisode } from "@/shared/api";
import { size } from "./hosts";

export function resourceText(u: { cpuCores: number; memBytes: number }): string {
  return `${u.cpuCores.toFixed(1)} cores, ${size(u.memBytes)}`;
}

export function pressureMetric(host: Host, ep: PressureEpisode): string {
  if (ep.reasons.includes("cpu")) return `CPU ${Math.round(host.cpu)}% busy`;
  if (ep.reasons.includes("load")) return `load ${Math.round(host.load)}`;
  if (ep.reasons.includes("memory")) {
    const free = `${size(Math.max(0, host.memTotal - host.memUsed))} free`;
    return ep.reasons.includes("swap") && host.swapTotal ? `${free}, swap ${Math.round(((host.swapUsed ?? 0) / host.swapTotal) * 100)}% full` : free;
  }
  return "pressure forced on";
}

export function stallNote(host: Host | undefined, sessionId: string): string | null {
  const quiet = host?.stalled?.find((s) => s.id === sessionId);
  if (!host || !quiet) return null;
  const why = host.episode ? ` (${pressureMetric(host, host.episode)})` : "";
  const long = quiet.quietSecs >= 60 ? `${Math.floor(quiet.quietSecs / 60)} min` : `${quiet.quietSecs} s`;
  return `No progress for ${long}: the host is overloaded${why}.`;
}

export function episodeLength(ep: PressureEpisode, now: number): string {
  const ms = Math.max(0, (ep.end ?? now) - ep.start);
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  const text = s < 60 ? `${s} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  return ep.end == null ? `${text} so far` : text;
}

const gbOf = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

export function episodePeaks(ep: PressureEpisode): string {
  const p = ep.peak;
  const parts = [`Load ${Math.round(p.load)} on ${p.cores} cores`, `memory ${gbOf(p.memUsed)} of ${gbOf(p.memTotal)} GB`];
  if (p.cpu != null) parts.unshift(`CPU ${Math.round(p.cpu)}% busy`);
  if (p.swapTotal > 0) parts.push(`swap ${gbOf(p.swapUsed)} of ${gbOf(p.swapTotal)} GB`);
  return parts.join(" · ");
}

export const episodeStart = (ep: PressureEpisode) =>
  new Date(ep.start).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function mergePages(recent: PressureEpisode[], older: PressureEpisode[]): PressureEpisode[] {
  const seen = new Set<string>();
  return [...recent, ...older].filter((e) => !seen.has(e.id) && seen.add(e.id)).sort((a, b) => b.start - a.start);
}
