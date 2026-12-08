// The EQ, even volume and the visualiser's ears. Audio only goes through the Web Audio graph once
// you turn the EQ on or open the visualiser: until then the browser plays it directly, and even
// volume works by turning the player's own volume down (it can't go past full that way).
import { audio } from "./media.ts";
import { BANDS, getPrefs, type Prefs } from "./prefs.ts";

let ctx: AudioContext | null = null;
let filters: BiquadFilterNode[] = [];
let preamp: GainNode | null = null;
let analyser: AnalyserNode | null = null;
let leveller: GainNode | null = null;

function build() {
  if (ctx) return;
  ctx = new AudioContext({ latencyHint: "playback" });
  const source = ctx.createMediaElementSource(audio);
  preamp = ctx.createGain();
  leveller = ctx.createGain();
  filters = BANDS.map((frequency, i) => {
    const f = ctx!.createBiquadFilter();
    f.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
    f.frequency.value = frequency;
    f.Q.value = 1.1;
    return f;
  });
  analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0.8;
  let node: AudioNode = source.connect(leveller).connect(preamp);
  for (const f of filters) node = node.connect(f);
  node.connect(analyser).connect(ctx.destination);
  applyEq(getPrefs().eq);
  applyLevel();
}

// Sets the bands. Boosting lowers the overall level by the biggest boost, so loud songs don't distort.
export function applyEq(eq: Prefs["eq"]) {
  if (!ctx || !preamp) return;
  const gains = eq.on ? eq.gains : eq.gains.map(() => 0);
  filters.forEach((f, i) => f.gain.setTargetAtTime(gains[i] ?? 0, ctx!.currentTime, 0.05));
  const headroom = Math.max(0, ...gains);
  preamp.gain.setTargetAtTime(10 ** (-headroom / 20), ctx.currentTime, 0.05);
}

// Called from a click (play, open the visualiser): browsers only start audio processing then.
export function wakeAudio(force = false) {
  if (!ctx && (force || getPrefs().eq.on)) build();
  if (ctx?.state === "suspended") void ctx.resume().catch(() => {});
}

export function getAnalyser(): AnalyserNode | null {
  wakeAudio(true);
  return analyser;
}

export const sampleRate = () => ctx?.sampleRate ?? 48000;

// ---------- Even volume: each song's gain from the server (dB), your volume slider, and the switch.
let songGain = 0;
let userVolume = 1;

export function setSongGain(db: number | null) { songGain = db ?? 0; applyLevel(); }
export function setUserVolume(volume: number) { userVolume = volume; applyLevel(); }

export function applyLevel() {
  const db = getPrefs().level ? songGain : 0;
  if (ctx && leveller) {
    // In the graph a quiet song can be lifted as well as a loud one lowered.
    leveller.gain.setTargetAtTime(10 ** (db / 20), ctx.currentTime, 0.02);
    audio.volume = userVolume;
  } else {
    audio.volume = userVolume * Math.min(1, 10 ** (db / 20));
  }
}
