export type Transcribe = (audio: Blob) => Promise<string>;

let shared: AudioContext | null = null;

function sharedContext(): AudioContext | null {
  if (shared && shared.state !== "closed") return shared;
  try {
    const Ctx = (window as any).AudioContext ?? (window as any).webkitAudioContext;
    shared = Ctx ? (new Ctx() as AudioContext) : null;
  } catch {
    shared = null;
  }
  return shared;
}

function resumeShared() {
  const ctx = sharedContext();
  if (!ctx || ctx.state === "running") return;
  try {
    void ctx.resume().catch(() => {});
  } catch {}
}

export const PAUSE_MS = 700;
export const MAX_SEGMENT_MS = 15_000;
const IDLE_RESTART_MS = 10_000;
const TICK_MS = 50;
const MIN_SPEECH_LEVEL = 0.012;

export function canRecord(): boolean {
  return !!navigator.mediaDevices?.getUserMedia && typeof (window as any).MediaRecorder === "function" && typeof (window as any).AudioContext === "function";
}

function recordingType(): string {
  const MR = (window as any).MediaRecorder;
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"]) {
    try {
      if (MR.isTypeSupported?.(type)) return type;
    } catch {}
  }
  return "";
}

export function captureError(e: unknown): string {
  const name = (e as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "not-allowed";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError") return "audio-capture";
  return "audio-capture";
}

export class Segmenter {
  private noise = MIN_SPEECH_LEVEL / 3;
  spoke = false;
  private lastVoice = 0;
  private start: number;

  constructor(now: number) {
    this.start = now;
  }

  feed(level: number, now: number): "go" | "send" | "drop" {
    const loud = level > Math.max(MIN_SPEECH_LEVEL, this.noise * 3);
    if (loud) {
      this.spoke = true;
      this.lastVoice = now;
    } else {
      this.noise = this.noise * 0.98 + level * 0.02;
    }
    if (this.spoke && now - this.lastVoice >= PAUSE_MS) return "send";
    if (this.spoke && now - this.start >= MAX_SEGMENT_MS) return "send";
    if (!this.spoke && now - this.start >= IDLE_RESTART_MS) return "drop";
    return "go";
  }

  restart(now: number) {
    this.spoke = false;
    this.start = now;
    this.lastVoice = 0;
  }
}

interface Result {
  transcript: string;
  isFinal: boolean;
}

export class ServerRecognition {
  continuous = true;
  interimResults = true;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onend: (() => void) | null = null;

  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private wake: (() => void) | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private segmenter: Segmenter | null = null;
  private tick: ReturnType<typeof setInterval> | null = null;
  private results: Result[] = [];
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  private aborted = false;
  private ended = false;

  constructor(private transcribe: Transcribe) {}

  start() {
    sharedContext();
    resumeShared();
    void this.open();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.halt();
    void this.cut(this.segmenter?.spoke ?? false, false).then(() => this.queue.then(() => this.end()));
  }

  abort() {
    this.stopped = true;
    this.aborted = true;
    this.halt();
    void this.cut(false, false);
    this.end();
  }

  private async open() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      this.release();
      this.onerror?.({ error: captureError(e) });
      this.end();
      return;
    }
    if (this.stopped) {
      this.release();
      return;
    }
    try {
      const ctx = sharedContext();
      if (!ctx) throw new Error("This browser cannot analyse audio.");
      this.source = ctx.createMediaStreamSource(this.stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.source.connect(this.analyser);
      resumeShared();
      this.wake = () => resumeShared();
      document.addEventListener("pointerdown", this.wake, true);
      document.addEventListener("keydown", this.wake, true);
      this.segmenter = new Segmenter(Date.now());
      this.record();
      const samples = new Float32Array(this.analyser.fftSize);
      this.tick = setInterval(() => this.listen(samples), TICK_MS);
    } catch (e) {
      this.onerror?.({ error: "audio-capture", message: String((e as Error)?.message ?? e) });
      this.halt();
      this.release();
      this.end();
    }
  }

  private listen(samples: Float32Array) {
    if (!this.analyser || !this.segmenter) return;
    this.analyser.getFloatTimeDomainData(samples as Float32Array<ArrayBuffer>);
    let sum = 0;
    for (const s of samples) sum += s * s;
    const now = Date.now();
    const verdict = this.segmenter.feed(Math.sqrt(sum / samples.length), now);
    if (verdict === "go") return;
    void this.cut(verdict === "send", true);
    this.segmenter.restart(now);
  }

  private record() {
    if (!this.stream) return;
    const type = recordingType();
    const recorder = type ? new MediaRecorder(this.stream, { mimeType: type }) : new MediaRecorder(this.stream);
    this.chunks = [];
    const chunks = this.chunks;
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    this.recorder = recorder;
    recorder.start(250);
  }

  private cut(send: boolean, next: boolean): Promise<void> {
    const recorder = this.recorder;
    this.recorder = null;
    const handed = new Promise<void>((resolve) => {
      if (!recorder || recorder.state === "inactive") return resolve();
      const chunks = this.chunks;
      recorder.onstop = () => {
        if (send && !this.aborted && chunks.length > 0) this.send(new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || "audio/webm" }));
        if (!next) this.release();
        resolve();
      };
      try {
        recorder.stop();
      } catch {
        resolve();
      }
    });
    if (next && !this.stopped) this.record();
    else if (!next && (!recorder || recorder.state === "inactive")) this.release();
    return handed;
  }

  private send(audio: Blob) {
    this.queue = this.queue.then(async () => {
      if (this.aborted) return;
      let text = "";
      try {
        text = (await this.transcribe(audio)).trim();
      } catch (e) {
        if (!this.aborted) this.onerror?.({ error: "transcription", message: String((e as Error)?.message ?? e) });
        return;
      }
      if (!text || this.aborted) return;
      this.results.push({ transcript: text, isFinal: true });
      const results = this.results.map((r) => Object.assign([{ transcript: r.transcript }], { isFinal: r.isFinal }));
      this.onresult?.({ results });
    });
  }

  private halt() {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
  }

  private release() {
    if (this.wake) {
      document.removeEventListener("pointerdown", this.wake, true);
      document.removeEventListener("keydown", this.wake, true);
      this.wake = null;
    }
    this.source?.disconnect();
    this.source = null;
    this.analyser?.disconnect();
    this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private end() {
    if (this.ended) return;
    this.ended = true;
    this.onend?.();
  }
}
