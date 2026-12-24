import {
  type ConnectorAccount,
  type ConnectTarget,
  displayName,
  entryFor,
  type Service,
  ServiceTile,
  sectionOf,
  shortError,
  targetFor,
  whereText,
} from "@/entities/connector";
import { CHEVRON_RIGHT, Icon, OUT } from "@/shared/ui";
import { originHost } from "../lib/originHost";
import type { Ask, FlowProps } from "../model/flow";
import { AccountMarks } from "./AccountMarks";
import { FlowPanel } from "./FlowPanel";

interface CardProps extends FlowProps {
  asks: Ask[];
  onSession(id: string): void;
  service: Service;
  accounts: ConnectorAccount[];
  targets: ConnectTarget[];
  onConnect(): void;
  onOpen(): void;
  onReconnect(target: ConnectTarget): void;
}

export function ServiceCard(props: CardProps) {
  const { service, accounts, flow } = props;
  const section = flow?.section ?? (props.asks.length ? "needs" : sectionOf(service));
  const broken = accounts.map((a) => entryFor(service, a)).find((e) => e?.server.status === "failed");
  const retry = broken && targetFor(service, broken.account);
  const widgets = service.entries.some((e) => e.server.appTools > 0);
  const state =
    flow && flow.phase !== "done"
      ? "busy"
      : service.entries.some((e) => e.server.status === "connected") && !broken
        ? "ok"
        : broken
          ? "bad"
          : service.entries.some((e) => e.server.status === "pending")
            ? "busy"
            : null;
  const waiting = props.asks.length > 0 && state !== "busy" && state !== "bad";
  const label = waiting
    ? "Asked for"
    : state === "busy"
      ? flow
        ? "Signing in"
        : "Connecting"
      : state === "ok"
        ? "Connected"
        : state === "bad"
          ? "Not working"
          : null;
  const own = service.entries.length > 0 && !service.known;
  return (
    <article className={`cx-card ${broken ? "cx-card-bad" : section === "needs" ? "cx-card-asked" : ""}`} aria-label={service.name}>
      <div className="cx-top">
        <ServiceTile service={service} />
        {label && <span className={`cx-state cx-state-${waiting ? "warn" : state}`}>{label}</span>}
      </div>
      <h3 className="cx-name">
        <button type="button" className="cx-open" onClick={props.onOpen} aria-haspopup="dialog">
          {service.name}
        </button>
        {widgets && (
          <span className="connector-badge" title="Some of its tools come with a widget, such as a chart, shown in the thread">
            widgets
          </span>
        )}
      </h3>
      {!flow &&
        (broken?.server.error ? (
          <p className="cx-err">{shortError(broken.server.error)}</p>
        ) : (
          <p className="cx-desc muted">
            {service.about ||
              (own
                ? `${displayName(service.entries[0].server).via}${service.entries[0].server.origin ? ` · ${originHost(service.entries[0].server.origin)}` : ""}`
                : "")}
          </p>
        ))}
      {props.asks.map((a) => (
        <p key={a.requestId} className="cx-asked small">
          <span className="muted">Asked for by</span>
          <button type="button" className="btn-text btn-small cx-asked-by" onClick={() => props.onSession(a.session.id)}>
            {a.session.title}
          </button>
        </p>
      ))}
      {flow && <FlowPanel {...props} />}
      {(!flow || flow.phase === "done") && (
        <div className="cx-foot">
          <AccountMarks service={service} accounts={accounts} />
          <span className="cx-where muted small">{broken ? displayName(broken.server).via : whereText(service, accounts)}</span>
          <span className="spacer" />
          {retry?.kind === "retry" && !flow && (
            <button type="button" className="btn btn-small" onClick={() => props.onReconnect(retry)}>
              Retry
            </button>
          )}
          {!retry && !flow && props.asks.length > 0 && props.targets.length > 0 && (
            <button type="button" className="btn-primary btn-small" onClick={props.onConnect} aria-label={`Connect ${service.name}`}>
              Connect
            </button>
          )}
          {!retry && !flow && !(props.asks.length > 0 && props.targets.length > 0) && (
            <span className="cx-chev" aria-hidden="true">
              <Icon d={CHEVRON_RIGHT} size={14} />
            </span>
          )}
        </div>
      )}
    </article>
  );
}

export function AvailableCard({ service, targets, onConnect, onOpen, accounts }: CardProps) {
  const link = accounts.map((a) => targetFor(service, a)).find((t) => t?.kind === "open");
  const note = service.known?.note;
  return (
    <div className="cx-avail" role="group" aria-label={service.name}>
      <ServiceTile service={service} size="md" />
      <span className="cx-avail-text">
        <strong>
          <button type="button" className="cx-open" onClick={onOpen} aria-haspopup="dialog">
            {service.name}
          </button>
        </strong>
        <span className="muted small">
          {service.about || (service.entries[0] ? displayName(service.entries[0].server).via : "")}
          {note ? ` · ${note}` : ""}
        </span>
      </span>
      {targets.length > 0 ? (
        <button type="button" className="btn btn-small" onClick={onConnect} aria-label={`Connect ${service.name}`}>
          Connect
        </button>
      ) : link?.kind === "open" ? (
        <a className="btn btn-small" href={link.url} target="_blank" rel="noreferrer" aria-label={`Connect ${service.name} on ChatGPT`}>
          Open <Icon d={OUT} size={11} />
        </a>
      ) : null}
    </div>
  );
}
