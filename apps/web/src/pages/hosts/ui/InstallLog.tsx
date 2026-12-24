import type { State } from "@/entities/yard";

export function InstallLog({ install, machine }: { install: State["installs"][string]; machine: string }) {
  const lines = install.lines.filter((l) => !l.startsWith("@@"));
  const failure = install.lines.find((l) => l.startsWith("@@fail "))?.slice(7);
  return (
    <div className="host-problem">
      <div>
        {install.running
          ? `Installing Crew on ${machine}…`
          : install.ok
            ? `Installed. Connecting to ${machine}…`
            : `The install on ${machine} failed${failure ? `: ${failure}` : "."}`}
      </div>
      {lines.length > 0 && (
        <pre className="install-log" aria-live="polite">
          {lines.slice(-8).join("\n")}
        </pre>
      )}
    </div>
  );
}
