import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser ES module without type declarations
import { createVoiceController } from "../public/voice-core.mjs";

/** Fakes for the Web Speech API. */
function fakes() {
  const log: string[] = [];
  const recognition: Record<string, any> = {
    running: false,
    start() { if (this.running) throw new Error("already started"); this.running = true; log.push("rec.start"); },
    abort() { this.running = false; log.push("rec.abort"); },
    hear(text: string) { this.onresult({ results: [[{ transcript: text }]] }); },
    end() { this.running = false; this.onend(); },
  };
  const utterances: any[] = [];
  const synth = { speak: (u: any) => { utterances.push(u); log.push(`say:${u.text}`); }, cancel: () => log.push("synth.cancel") };
  class Utterance { text: string; onend?: () => void; onerror?: () => void; lang = ""; constructor(t: string) { this.text = t; } }
  const sent: string[] = [];
  const v = createVoiceController({ recognition, synth, Utterance, sendText: (t: string) => sent.push(t) });
  return { v, recognition, utterances, sent, log };
}

describe("voice controller", () => {
  it("sends recognised speech like typed text, then waits for the agent", () => {
    const { v, recognition, sent } = fakes();
    v.setMic(true);
    expect(recognition.running).toBe(true);
    recognition.hear("hello");
    expect(sent).toEqual(["hello"]);
    expect(recognition.running).toBe(false);
    expect(v.state.awaitingAgent).toBe(true);
  });

  it("mic is off while the agent speaks and comes back afterwards", () => {
    const { v, recognition, utterances } = fakes();
    v.setMic(true);
    recognition.hear("hello");
    v.speak("This call is recorded.");
    v.turnComplete(); // firewall message arrives after agent_say
    expect(recognition.running).toBe(false);
    expect(v.state.speaking).toBe(1);
    utterances[0].onend();
    expect(recognition.running).toBe(true);
  });

  it("ignores audio captured while the agent is speaking (no echo loop)", () => {
    const { v, recognition, sent } = fakes();
    v.setMic(true);
    v.speak("Am I speaking with Ravi?");
    recognition.onresult({ results: [[{ transcript: "Am I speaking with Ravi" }]] });
    expect(sent).toEqual([]);
  });

  it("silent firewall outcome (no agent_say) still gives the mic back", () => {
    const { v, recognition } = fakes();
    v.setMic(true);
    recognition.hear("hello");
    v.turnComplete();
    expect(recognition.running).toBe(true);
  });

  it("typed input also pauses the mic until the agent's turn is over", () => {
    const { v, recognition } = fakes();
    v.setMic(true);
    v.borrowerSent();
    expect(recognition.running).toBe(false);
    v.turnComplete();
    expect(recognition.running).toBe(true);
  });

  it("gives the mic back even if the browser never fires onend", () => {
    const timers: (() => void)[] = [];
    const rec: Record<string, any> = { running: false, start() { this.running = true; }, abort() { this.running = false; } };
    class U { text: string; constructor(t: string) { this.text = t; } }
    const v = createVoiceController({ recognition: rec, synth: { speak() {}, cancel() {} }, Utterance: U, sendText() {},
      setTimer: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimer() {} });
    v.setMic(true);
    v.speak("hello there");
    expect(rec.running).toBe(false);
    timers[0]!(); // safety timer fires
    expect(v.state.speaking).toBe(0);
    expect(rec.running).toBe(true);
  });

  it("works without speech recognition (typing fallback) and reports support", () => {
    const v = createVoiceController({ recognition: null, synth: null, Utterance: null, sendText: () => {} });
    expect(v.supported).toEqual({ stt: false, tts: false });
    v.setMic(true);
    v.speak("x");
    expect(v.state.micWanted).toBe(false);
  });
});

describe("speech output is only fed approved text", () => {
  it("live.js calls voice.speak exactly once, inside the agent_say handler", () => {
    const src = readFileSync("public/live.js", "utf8");
    const calls = [...src.matchAll(/\.speak\(/g)];
    expect(calls).toHaveLength(1);
    const agentSay = src.slice(src.indexOf('case "agent_say"'), src.indexOf('case "firewall"'));
    expect(agentSay).toContain("voice.speak(m.text)");
    expect(src).not.toMatch(/speechSynthesis\.speak/);
  });
});
