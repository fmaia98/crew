import type { ReactNode } from "react";
import type { HostEntry } from "@/shared/api";

export function explainHostError(entry: HostEntry): { title: string; hint?: ReactNode; install?: boolean } {
  const err = entry.error ?? "";
  const dest = entry.destination ?? "";
  const machine = dest.replace(/^.*@/, "");
  if (/Connection lost/i.test(err)) return { title: "Connection lost. Reconnecting…" };
  if (entry.kind === "ssh" && entry.noDaemon)
    return {
      title: `SSH works, but Crew isn't running on ${machine} yet.`,
      hint: "Install it from here: it downloads Crew for that machine and runs it as a service in your user account. Nothing else on the machine changes.",
      install: true,
    };
  if (entry.kind === "ssh") {
    if (/Could not resolve hostname/i.test(err))
      return { title: `Can't find ${machine}.`, hint: "Check the name. A Tailscale machine also answers to its full name, like box.tailnet.ts.net." };
    if (/Permission denied/i.test(err))
      return {
        title: "SSH refused the login.",
        hint: (
          <>
            Make <code>ssh {dest}</code> work in Terminal without a password prompt (a key or Tailscale SSH), then wait for the retry.
          </>
        ),
      };
    if (/Host key verification failed/i.test(err))
      return {
        title: "The host key is not trusted yet.",
        hint: (
          <>
            Run <code>ssh {dest}</code> once in Terminal and accept the key.
          </>
        ),
      };
    if (/timed out|No route to host|Network is unreachable/i.test(err) && !/os error/i.test(err))
      return { title: `Can't reach ${machine}.`, hint: "Is it on, and on the same network or tailnet?" };
  }
  return { title: err || "Not connected." };
}
