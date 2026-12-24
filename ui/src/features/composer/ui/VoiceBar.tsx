export const VOICE_PHASE: Record<string, string> = {
  listening: "Listening",
  waiting: "Waiting for the mate",
  speaking: "Reading aloud",
};

export function VoiceBar({ state, phase, canSpeak, onStop, onEnd }: { state: string; phase: string; canSpeak: boolean; onStop(): void; onEnd(): void }) {
  return (
    <div className={`voice-bar voice-${phase}`}>
      <span className="voice-dot" aria-hidden="true" />
      <span className="voice-state" role="status">
        Voice mode · {state}
      </span>
      {!canSpeak && <span className="muted small">Answers can't be read aloud in this browser</span>}
      <span className="spacer" />
      {phase === "speaking" && (
        <button type="button" className="btn-text" aria-label="Stop reading aloud" onClick={onStop}>
          Stop
        </button>
      )}
      <button type="button" className="btn-text" aria-label="Turn off voice mode" onClick={onEnd}>
        Turn off
      </button>
    </div>
  );
}
