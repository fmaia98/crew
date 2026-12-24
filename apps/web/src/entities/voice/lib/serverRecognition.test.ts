import { afterEach, describe, expect, test } from "bun:test";
import { captureError, MAX_SEGMENT_MS, PAUSE_MS, Segmenter, ServerRecognition } from "./serverRecognition";
import { recognitionProblem } from "./voice";

const SPEECH = 0.1;
const ROOM = 0.003;

function run(seg: Segmenter, level: number, from: number, ms: number): { verdict: string; at: number } {
  for (let t = from; t <= from + ms; t += 50) {
    const verdict = seg.feed(level, t);
    if (verdict !== "go") return { verdict, at: t };
  }
  return { verdict: "go", at: from + ms };
}

describe("Segmenter", () => {
  test("speech followed by a pause is cut and sent at the pause", () => {
    const seg = new Segmenter(0);
    expect(run(seg, ROOM, 0, 1000).verdict).toBe("go");
    expect(run(seg, SPEECH, 1000, 2000).verdict).toBe("go");
    const end = run(seg, ROOM, 3050, 2000);
    expect(end.verdict).toBe("send");
    expect(end.at - 3000).toBeGreaterThanOrEqual(PAUSE_MS);
    expect(end.at - 3000).toBeLessThan(PAUSE_MS + 200);
  });

  test("a short breath inside a sentence does not cut it", () => {
    const seg = new Segmenter(0);
    run(seg, SPEECH, 0, 1000);
    expect(run(seg, ROOM, 1050, PAUSE_MS - 200).verdict).toBe("go");
    expect(run(seg, SPEECH, 1600, 1000).verdict).toBe("go");
  });

  test("long speech without a pause is still cut, so words keep coming", () => {
    const seg = new Segmenter(0);
    const cut = run(seg, SPEECH, 0, MAX_SEGMENT_MS + 1000);
    expect(cut.verdict).toBe("send");
    expect(cut.at).toBe(MAX_SEGMENT_MS);
  });

  test("silence is dropped, never sent (whisper invents words for it)", () => {
    const seg = new Segmenter(0);
    const cut = run(seg, ROOM, 0, 20_000);
    expect(cut.verdict).toBe("drop");
  });

  test("a quiet room's own hum is not speech", () => {
    const quiet = new Segmenter(0);
    for (let t = 0; t < 8000; t += 50) quiet.feed(0.005, t);
    expect(quiet.spoke).toBe(false);
  });

  test("restart begins a new stretch", () => {
    const seg = new Segmenter(0);
    run(seg, SPEECH, 0, 500);
    seg.restart(600);
    expect(seg.spoke).toBe(false);
    expect(run(seg, ROOM, 650, 3000).verdict).toBe("go");
  });
});

describe("captureError", () => {
  test("a refused microphone reads as blocked; a missing one as not found", () => {
    expect(captureError({ name: "NotAllowedError" })).toBe("not-allowed");
    expect(captureError({ name: "NotFoundError" })).toBe("audio-capture");
    expect(recognitionProblem(captureError({ name: "NotAllowedError" }))).toContain("blocked");
  });

  test("a failed transcription says why", () => {
    expect(recognitionProblem("transcription", "This host has no speech-to-text")).toBe(
      "Voice input could not be transcribed: This host has no speech-to-text",
    );
  });
});

describe("ServerRecognition", () => {
  const saved = { nav: (globalThis as any).navigator };
  afterEach(() => {
    (globalThis as any).navigator = saved.nav;
  });

  test("a refused microphone reports not-allowed and ends", async () => {
    (globalThis as any).navigator = { mediaDevices: { getUserMedia: () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) } };
    const r = new ServerRecognition(async () => "never");
    const events: string[] = [];
    r.onerror = (e) => events.push(`error:${e.error}`);
    r.onend = () => events.push("end");
    r.start();
    await new Promise((done) => setTimeout(done, 10));
    expect(events).toEqual(["error:not-allowed", "end"]);
  });

  test("stopped before the microphone opened: ends once, keeps nothing open", async () => {
    let stopped = 0;
    const stream = { getTracks: () => [{ stop: () => stopped++ }] };
    (globalThis as any).navigator = { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } };
    const r = new ServerRecognition(async () => "never");
    let ends = 0;
    r.onend = () => ends++;
    r.start();
    r.abort();
    await new Promise((done) => setTimeout(done, 10));
    expect(ends).toBe(1);
    expect(stopped).toBe(1);
  });
});
