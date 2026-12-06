// Voice controller: browser speech-to-text (borrower) and text-to-speech (agent).
// Pure logic with injected browser objects, so it can be unit-tested with fakes.
//
// Rules it enforces:
//  - the mic is OFF while the agent speaks, and while we wait for the agent's reply;
//  - speech output happens only through speak(), which live.js calls only for "agent_say"
//    (server-approved text), never for drafts;
//  - recognised text is sent like typed text (typing always works as a fallback).
export function createVoiceController({
  recognition, synth, Utterance, sendText, onStatus = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
}) {
  const active = new Set(); // utterances currently queued or playing
  let micWanted = false; // user turned the mic on
  let listening = false; // recognition is running
  let speaking = 0; // agent utterances still playing
  let awaitingAgent = false; // we sent borrower text and the agent has not finished its turn

  if (recognition) {
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const text = last && last[0] ? String(last[0].transcript).trim() : "";
      if (!text || speaking > 0 || awaitingAgent) return; // never act on audio captured while the agent talks
      awaitingAgent = true;
      stopListening();
      onStatus(`heard: "${text}"`);
      sendText(text);
    };
    recognition.onend = () => {
      listening = false;
      maybeListen();
    };
    recognition.onerror = (e) => {
      onStatus(`mic error: ${e.error}`);
      if (e.error === "not-allowed" || e.error === "service-not-allowed") micWanted = false;
    };
  }

  function maybeListen() {
    if (!recognition || !micWanted || listening || speaking > 0 || awaitingAgent) return;
    try {
      recognition.start();
      listening = true;
      onStatus("listening… speak now");
    } catch {
      /* start() throws if already started; onend will retry */
    }
  }

  function stopListening() {
    if (recognition && listening) {
      listening = false;
      recognition.abort();
    }
  }

  return {
    supported: { stt: Boolean(recognition), tts: Boolean(synth && Utterance) },

    setMic(on) {
      micWanted = Boolean(on) && Boolean(recognition);
      if (micWanted) maybeListen();
      else {
        stopListening();
        onStatus("mic off");
      }
    },

    /** Typed input also waits for the agent, so the mic does not pick up the agent's reply. */
    borrowerSent() {
      awaitingAgent = true;
      stopListening();
    },

    /** Speak server-approved agent text. Mic goes off first and comes back after playback. */
    speak(text) {
      if (!synth || !Utterance) return;
      speaking++;
      stopListening();
      onStatus("agent speaking (mic off)");
      const u = new Utterance(text);
      u.lang = "en-IN";
      active.add(u); // keep a reference: Chrome can drop onend for garbage-collected utterances
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimer(timer);
        active.delete(u);
        speaking = Math.max(0, speaking - 1);
        if (speaking === 0) {
          onStatus(micWanted ? "your turn" : "mic off");
          maybeListen();
        }
      };
      // Safety net if onend never fires: ~90 ms per character plus 3 s, then give the mic back.
      const timer = setTimer(finish, text.length * 90 + 3000);
      u.onend = u.onerror = finish;
      synth.speak(u);
    },

    /** Called on every "firewall" message: the agent's turn is over (spoken or silent). */
    turnComplete() {
      awaitingAgent = false;
      maybeListen();
    },

    stop() {
      micWanted = false;
      awaitingAgent = false;
      stopListening();
      if (synth) synth.cancel();
      speaking = 0;
    },

    get state() {
      return { micWanted, listening, speaking, awaitingAgent };
    },
  };
}
