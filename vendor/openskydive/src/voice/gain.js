// Automatic gain for raw microphone audio (realtime audio, src/agent/audio.js). A quiet microphone (a speaker at
// arm's length, a display microphone across the desk: speech peaks near -32 dBFS) went unheard by Gemini Live's
// voice activity detection, or was transcribed in the wrong language: in the room recordings of the voice bench
// (2026-12-19) 15 of 57 Breeze lines were missed. Gain follows the level of speech (chunks well above the noise
// floor), not of every chunk, so pauses do not pump the noise up, and is capped at MAX_GAIN.
const TARGET_RMS = 2900; // speech at about -21 dBFS
const MAX_GAIN = 16; // +24 dB
const MIN_SPEECH_RMS = 60;

export class Gain {
  constructor() {
    this.noise = 40; // floor estimate (RMS of PCM16; a quiet room measured 18 to 30)
    this.speech = 0; // speech level estimate; 0 until the first speech
    this.gain = 1;
    this.loud = false; // the last chunk was speech, judged against the noise floor
  }

  // PCM16 LE in, PCM16 LE out (a new Buffer when the gain is not 1).
  apply(pcm) {
    const n = pcm.length >> 1;
    if (!n) return pcm;
    let sum = 0;
    for (let i = 0; i < n; i++) { const x = pcm.readInt16LE(i * 2); sum += x * x; }
    const rms = Math.sqrt(sum / n);
    this.loud = rms > Math.max(this.noise * 3, MIN_SPEECH_RMS);
    if (this.loud) this.speech = this.speech ? 0.85 * this.speech + 0.15 * rms : rms;
    else this.noise = 0.97 * this.noise + 0.03 * Math.max(rms, 1);
    const want = this.speech ? Math.min(MAX_GAIN, Math.max(1, TARGET_RMS / this.speech)) : 1;
    this.gain += (want - this.gain) * 0.5;
    if (this.gain < 1.05) return pcm;
    const out = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * this.gain))), i * 2);
    return out;
  }
}
