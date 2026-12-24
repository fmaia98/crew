import { useLayoutEffect, useRef, useState } from "react";
import {
  type Choice,
  ENGINE_NAME,
  EngineIcon,
  effortFor,
  modelGroups,
  modelLabel,
  modelName,
  modelProvider,
  modelsForAccount,
  STANDARD_SPEED,
} from "@/entities/engine";
import type { Engine, ModelInfo, Models } from "@/shared/api";
import { capitalize } from "@/shared/lib";
import { AnchoredPopover, CHECK, CHEVRON_DOWN, CHEVRON_RIGHT, Icon } from "@/shared/ui";

function SpeedOptions({
  options,
  selected,
  onChange,
  onBack,
  nextTurn,
}: {
  options: NonNullable<ModelInfo["serviceTiers"]>;
  selected: string;
  onChange(value: string): void;
  onBack(): void;
  nextTurn?: boolean;
}) {
  return (
    <>
      <div className="popover-heading speed-heading">
        <button type="button" className="btn-icon" aria-label="Back to models" onClick={onBack}>
          <Icon d="M15 18l-6-6 6-6" />
        </button>
        <strong>Codex speed</strong>
      </div>
      {nextTurn && <p className="muted small speed-note">Applies to the next turn.</p>}
      <div className="effort-menu choice-menu" role="menu" aria-label="Codex speed">
        {options.map((tier) => (
          <button
            type="button"
            key={tier.id}
            className="picker-item"
            role="menuitemradio"
            autoFocus={tier.id === selected}
            aria-checked={tier.id === selected}
            onClick={() => onChange(tier.id)}
          >
            <span>{tier.name}</span>
            {tier.description && <small className="muted">{tier.description}</small>}
            {tier.id === selected && <Icon d={CHECK} size={13} />}
          </button>
        ))}
      </div>
    </>
  );
}

export function ModelPicker(props: {
  models: Models;
  value: Choice;
  engines: Engine[];
  onChange(next: Choice): void;
  speed?: { value: string; onChange(value: string): void; nextTurn?: boolean };
  handoff?: { blocked: boolean; onConfirm(next: Choice): void };
  accounts?: Partial<Record<Engine, string>>;
}) {
  const { models, value, engines, onChange, handoff } = props;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const speedTrigger = useRef<HTMLButtonElement>(null);
  const [showSpeed, setShowSpeed] = useState(false);
  const [confirm, setConfirm] = useState<Choice | null>(null);
  const [expanded, setExpanded] = useState<Engine[]>([]);
  const [providersExpanded, setProvidersExpanded] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const filtering = words.length > 0;
  const ordered = [value.engine, ...engines.filter((e) => e !== value.engine)];
  const catalog = ordered.map((engine) => ({
    engine,
    models: modelsForAccount(models[engine] ?? [], props.accounts?.[engine], engine === value.engine ? value.model : undefined),
  }));
  const filterable = catalog.reduce((n, entry) => n + entry.models.length, 0) > 12;
  const matches = filtering
    ? catalog.flatMap(({ engine, models: list }) => {
        const found = list.filter((m) => {
          const names = `${ENGINE_NAME[engine]} ${m.name} ${m.id} ${modelLabel(m, true)}`.toLowerCase();
          return words.every((word) => names.includes(word));
        });
        return found.length ? [{ engine, models: found }] : [];
      })
    : catalog;
  const popover = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const current = models[value.engine]?.find((m) => m.id === value.model);
  const label = modelName(models, value.engine, value.model);
  const currentProvider = value.engine === "opencode" ? modelProvider({ id: value.model }) : "";
  const speedOptions =
    value.engine === "codex" && props.speed && current?.serviceTiers?.length
      ? [STANDARD_SPEED, ...current.serviceTiers.filter((tier) => tier.id !== STANDARD_SPEED.id)]
      : [];
  const selectedSpeed = speedOptions.find((tier) => tier.id === props.speed?.value) ?? STANDARD_SPEED;
  const speedOpen = showSpeed && speedOptions.length > 0;
  useLayoutEffect(() => {
    if (!open || speedOpen) return;
    if (confirm) popover.current?.scrollTo({ top: 0 });
    else selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [open, speedOpen, confirm]);
  const backToModel = () => {
    setShowSpeed(false);
    requestAnimationFrame(() => speedTrigger.current?.focus({ preventScroll: true }));
  };
  const close = () => {
    setShowSpeed(false);
    setOpen(false);
    setConfirm(null);
    setExpanded([]);
    setProvidersExpanded([]);
    setFilter("");
  };
  return (
    <div className="picker">
      <button
        type="button"
        ref={anchor}
        className="btn-quiet model-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Model ${label}`}
        title={label}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="model-provider" aria-hidden="true">
          <EngineIcon engine={value.engine} size={14} />
        </span>
        <span className="model-trigger-label">{label}</span>
        <span className="muted">
          <Icon d={CHEVRON_DOWN} size={12} />
        </span>
      </button>
      {open && (
        <AnchoredPopover
          anchor={anchor}
          label={speedOpen ? "Codex speed" : "Model"}
          variant={speedOpen ? "speed-panel" : "model-panel"}
          onClose={close}
          onEscape={speedOpen ? backToModel : undefined}
        >
          {speedOpen ? (
            <SpeedOptions
              options={speedOptions}
              selected={selectedSpeed.id}
              nextTurn={props.speed?.nextTurn}
              onBack={backToModel}
              onChange={(tier) => {
                props.speed?.onChange(tier);
                backToModel();
              }}
            />
          ) : (
            <>
              <div className="popover-heading">
                <strong>Model</strong>
                {speedOptions.length > 0 && (
                  <button
                    type="button"
                    ref={speedTrigger}
                    className="btn-quiet speed-trigger"
                    aria-label={`Speed ${selectedSpeed.name}`}
                    onClick={() => setShowSpeed(true)}
                  >
                    <Icon d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z" size={14} />
                    {selectedSpeed.name}
                    <Icon d={CHEVRON_RIGHT} size={12} />
                  </button>
                )}
              </div>
              {filterable && !confirm && (
                <input
                  className="picker-filter"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter by model or provider"
                  aria-label="Filter models"
                  spellCheck={false}
                />
              )}
              <div className="model-popover" ref={popover}>
                {confirm && handoff && (
                  <div className="handoff-confirm" role="group" aria-label="Confirm hand-off">
                    <div>
                      <strong>Hand off to {ENGINE_NAME[confirm.engine]}</strong>: starts a new session in this folder with a summary of this one.
                    </div>
                    <div className="muted small">
                      {modelName(models, confirm.engine, confirm.model)} · {capitalize(confirm.effort)}
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={handoff.blocked}
                        onClick={() => {
                          handoff.onConfirm(confirm);
                          close();
                        }}
                      >
                        Hand off
                      </button>
                      <button type="button" className="btn-text" onClick={() => setConfirm(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {matches.map(({ engine, models: list }) => {
                  const isHandoff = !!handoff && engine !== value.engine;
                  const disabled = isHandoff && handoff.blocked;
                  const folded = !filtering && engine !== value.engine && !expanded.includes(engine);
                  return (
                    <div key={engine} className="picker-group">
                      {folded ? (
                        <button type="button" className="btn-text picker-fold" aria-expanded={false} onClick={() => setExpanded([...expanded, engine])}>
                          <span>
                            {`${ENGINE_NAME[engine]} · ${list.length} ${list.length === 1 ? "model" : "models"}`}
                            {handoff ? " · switching hands off" : ""}
                          </span>
                          <span className="muted">
                            <Icon d={CHEVRON_RIGHT} size={12} />
                          </span>
                        </button>
                      ) : (
                        <>
                          <div className="picker-head">
                            <span>{ENGINE_NAME[engine]}</span>
                          </div>
                          {isHandoff && (
                            <div className="picker-note">{disabled ? "Stop the running turn to hand off." : "Picking one hands off to a new session."}</div>
                          )}
                          {list.length === 0 && <div className="picker-empty">Not available</div>}
                          {modelGroups(engine, list).map((group) => {
                            const providerFolded = engine === "opencode" && !filtering && group.id !== currentProvider && !providersExpanded.includes(group.id);
                            if (providerFolded) {
                              return (
                                <button
                                  type="button"
                                  key={group.id}
                                  className="btn-text picker-fold provider-fold"
                                  aria-expanded={false}
                                  onClick={() => setProvidersExpanded([...providersExpanded, group.id])}
                                >
                                  <span>
                                    {group.name} · {group.models.length} {group.models.length === 1 ? "model" : "models"}
                                  </span>
                                  <span className="muted">
                                    <Icon d={CHEVRON_RIGHT} size={12} />
                                  </span>
                                </button>
                              );
                            }
                            return (
                              <div key={group.id} className="model-provider-group">
                                {engine === "opencode" && (
                                  <div className="picker-head model-provider-head">
                                    <span>{group.name}</span>
                                    <span>{group.models.length}</span>
                                  </div>
                                )}
                                {group.models.map((m) => {
                                  const isCurrent = engine === value.engine && m.id === value.model;
                                  return (
                                    <button
                                      type="button"
                                      key={m.id}
                                      ref={isCurrent ? selectedRow : undefined}
                                      className={`picker-item picker-model ${isCurrent ? "active" : ""} ${confirm?.engine === engine && confirm.model === m.id ? "active" : ""}`}
                                      disabled={disabled}
                                      aria-current={isCurrent ? "true" : undefined}
                                      onClick={() => {
                                        const next = { engine, model: m.id, effort: effortFor(m, value.effort) };
                                        if (isHandoff) {
                                          setConfirm(next);
                                          return;
                                        }
                                        onChange(next);
                                        close();
                                      }}
                                    >
                                      <span>{engine === "opencode" ? modelLabel(m) : m.name}</span>
                                      {isCurrent && <Icon d={CHECK} size={13} />}
                                    </button>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  );
                })}
                {filtering && matches.length === 0 && <div className="picker-empty">No models match “{filter}”.</div>}
              </div>
            </>
          )}
        </AnchoredPopover>
      )}
    </div>
  );
}
