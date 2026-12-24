import { type Actions, accountsOn, hostName, type State, usageOn } from "@/entities/yard";
import { Subscriptions } from "@/features/usage-meters";
import { MenuButton } from "@/shared/ui";

export function SubscriptionsPage({ state, actions }: { state: State; actions: Actions }) {
  return (
    <div className="hosts">
      <header className="bar">
        <MenuButton />
        <h1>Subscriptions</h1>
      </header>
      <div className="scroll">
        <div className="focused-page">
          <p className="muted">Your accounts and usage, across all hosts</p>
          <Subscriptions
            sources={["local", ...state.hosts.map((h) => h.id)].map((host) => ({
              host,
              name: hostName(state, host),
              usage: usageOn(state, host),
              accounts: accountsOn(state, host),
              engines: state.engines[host],
            }))}
            onManage={(host) => actions.go({ page: "hosts", ...(host ? { host } : {}), tab: "engines" })}
            onRemove={(host, account) => actions.removeAccount(host, account)}
          />
        </div>
      </div>
    </div>
  );
}
