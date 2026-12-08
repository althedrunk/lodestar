// The FLAC check: is a "lossless" file really lossless? MP3 and AAC throw away the highest
// sounds, so a FLAC made from one has a flat ceiling where the encoder cut them off (about
// 16 kHz for a 128k MP3, 19-20 kHz for 256k-320k). A real CD-quality file has sound up to
// about 22 kHz, or fades away gently. Hi-res files made from a CD copy stop at CD's limit.
//
// Lodestar decodes a short slice from the middle of the song (with the small `flac` tool),
// measures how loud each pitch is, and looks for that ceiling. It only ever warns: some
// genuine recordings have no high end at all.
import { spawn } from "node:child_process";

export type Verdict = "genuine" | "lossy" | "lossy-high" | "upsampled" | "unknown";
export interface Check {
  verdict: Verdict;
  cutoffHz: number | null;        // where the sound stops (the ceiling, or the highest sound found)
  sampleRate: number | null;
  note: string;                   // a plain sentence for people
}
export interface Picture { sampleRate: number; seconds: number; columns: number; rows: number; data: string /* base64, 0-255 */ }

const SLICE_S = 15;
const FFT = 4096;
const HOP = 2048;
const ROWS = 160;

// Decodes a slice of a FLAC file to samples (mono, -1..1).
async function decodeSlice(path: string, durationS: number | null): Promise<{ samples: Float32Array; sampleRate: number }> {
  const start = !durationS || durationS < SLICE_S + 10 ? 0 : Math.floor(Math.min(durationS * 0.35, durationS - SLICE_S - 5));
  // A song shorter than the slice (a skit, an intro) is decoded whole.
  const whole = ["-d", "-c", "-s", path];
  if (durationS && durationS <= SLICE_S + 1) return readWav(await run("flac", whole, 64 * 1024 * 1024, 90_000));
  try {
    return readWav(await run("flac", ["-d", "-c", "-s", `--skip=${fmt(start)}`, `--until=+${fmt(SLICE_S)}`, path], 64 * 1024 * 1024, 90_000));
  } catch (error) {
    // The song was shorter than its listing said.
    if (/after end of input|more samples than in stream/i.test(String((error as Error).message))) return readWav(await run("flac", whole, 64 * 1024 * 1024, 90_000));
    throw error;
  }
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String((s % 60).toFixed(2)).padStart(5, "0")}`;

function run(cmd: string, args: string[], maxBytes: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let err = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Decoding took too long")); }, timeoutMs);
    child.stdout.on("data", (b: Buffer) => {
      size += b.length;
      if (size > maxBytes) { child.kill("SIGKILL"); return; }
      chunks.push(b);
    });
    child.stderr.on("data", (b: Buffer) => { if (err.length < 2000) err += b.toString(); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(chunks);
      // flac exits non-zero on small damage but still decodes the rest; use what came out.
      if (out.length > 44) resolve(out);
      else reject(new Error(err.trim().split(/\n\s*\n/).pop()?.replace(/\s+/g, " ") || `flac exited with ${code}`));
    });
  });
}

function readWav(buf: Buffer): { samples: Float32Array; sampleRate: number } {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("Not a WAV stream");
  let pos = 12;
  let channels = 0, sampleRate = 0, bits = 0, dataAt = -1, dataLen = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    let len = buf.readUInt32LE(pos + 4);
    if (id === "fmt ") {
      channels = buf.readUInt16LE(pos + 10);
      sampleRate = buf.readUInt32LE(pos + 12);
      bits = buf.readUInt16LE(pos + 22);
    } else if (id === "data") {
      dataAt = pos + 8;
      // Streamed WAVs may claim a length they never reach.
      dataLen = Math.min(len === 0 || len === 0xffffffff ? Infinity : len, buf.length - dataAt);
      break;
    }
    if (len % 2) len++;
    pos += 8 + len;
  }
  if (dataAt < 0 || !channels || !sampleRate || ![16, 24, 32].includes(bits)) throw new Error("Unreadable audio");
  const bytes = bits / 8;
  const frames = Math.floor(dataLen / (bytes * channels));
  const samples = new Float32Array(frames);
  const scale = 1 / (2 ** (bits - 1)) / channels;
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const at = dataAt + (i * channels + c) * bytes;
      sum += bits === 16 ? buf.readInt16LE(at) : bits === 24 ? buf.readIntLE(at, 3) : buf.readInt32LE(at);
    }
    samples[i] = sum * scale;
  }
  return { samples, sampleRate };
}

// In-place radix-2 FFT.
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// Power at each pitch for every short window of the slice, in dB.
function spectra(samples: Float32Array): Float64Array[] {
  const window = new Float64Array(FFT).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT - 1)));
  const norm = 1 / (FFT * FFT / 4);
  const out: Float64Array[] = [];
  for (let at = 0; at + FFT <= samples.length; at += HOP) {
    const re = new Float64Array(FFT), im = new Float64Array(FFT);
    for (let i = 0; i < FFT; i++) re[i] = samples[at + i] * window[i];
    fft(re, im);
    const power = new Float64Array(FFT / 2);
    for (let k = 0; k < FFT / 2; k++) power[k] = (re[k] * re[k] + im[k] * im[k]) * norm;
    out.push(power);
  }
  return out;
}

const dB = (p: number) => 10 * Math.log10(p + 1e-20);

// The ceiling test, on the average spectrum.
export function judge(frames: Float64Array[], sampleRate: number): Check {
  const bins = FFT / 2;
  const hz = sampleRate / FFT;
  const avg = new Float64Array(bins);
  for (const f of frames) for (let k = 0; k < bins; k++) avg[k] += f[k] / frames.length;
  const level = Array.from(avg, dB);
  const bin = (f: number) => Math.min(bins - 1, Math.max(0, Math.round(f / hz)));
  const mean = (from: number, to: number) => {
    let s = 0, n = 0;
    for (let k = bin(from); k <= bin(to); k++) { s += avg[k]; n++; }
    return dB(s / Math.max(1, n));
  };
  const peak = (from: number, to: number) => {
    let m = -200;
    for (let k = bin(from); k <= bin(to); k++) m = Math.max(m, level[k]);
    return m;
  };
  // The typical level over a range, so a stray spike near the top can't hide a dead band.
  const median = (from: number, to: number) => {
    const v = level.slice(bin(from), bin(to) + 1).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : -200;
  };
  const nyquist = sampleRate / 2;
  const ref = mean(1000, 6000);
  if (!frames.length || ref < -75) return { verdict: "unknown", cutoffHz: null, sampleRate, note: "Too quiet to tell" };

  // The highest pitch that still carries sound worth the name.
  let top = 0;
  for (let k = bins - 1; k > 0; k--) if (level[k] > ref - 75) { top = k * hz; break; }

  // The sharpest shelf between 11 kHz and CD's limit: loud below, nearly nothing above.
  const searchTo = Math.min(nyquist, 22050) - 400;
  let best = { at: 0, drop: 0, above: 0 };
  for (let f = 11000; f <= searchTo; f += hz) {
    const below = mean(f - 700, f - 150);
    const above = mean(f + 150, Math.min(f + 900, nyquist - 50));
    if (below - above > best.drop) best = { at: f, drop: below - above, above: above - ref };
  }
  // A shelf counts when the sound falls off a cliff and stays gone up to CD's limit.
  const stays = best.at ? peak(best.at + 300, Math.min(nyquist, 22050) - 50) - ref : 0;
  const shelf = best.drop >= 25 && best.above <= -55 && stays <= -50;
  const khz = (f: number) => `${(f / 1000).toFixed(1)} kHz`;

  if (shelf && best.at < 19000) {
    return { verdict: "lossy", cutoffHz: Math.round(best.at), sampleRate, note: `Sound stops sharply at ${khz(best.at)}, typical of an MP3 or AAC made into a FLAC` };
  }
  // Near CD's limit a real master can roll off sharply too (about 20.6 kHz in tests), but keeps
  // a faint noise floor above it (66-78 dB down). 320k MP3s stop lower (about 20.0-20.5 kHz)
  // and usually leave near-silence above (88-100 dB down). Either sign will do.
  const deep = best.at ? median(best.at + 300, Math.min(nyquist, 22050) - 300) - ref : 0;
  if (shelf && best.at < 20700 && (best.at < 20300 || deep <= -85)) {
    return { verdict: "lossy-high", cutoffHz: Math.round(best.at), sampleRate, note: `Sound stops sharply at ${khz(best.at)}, typical of a high-quality MP3 or AAC made into a FLAC` };
  }
  // Hi-res: real hi-res has sound above CD's limit; one made from a CD stops there.
  if (sampleRate > 48000) {
    // Measured from 25 kHz: making a CD copy into hi-res leaves a little spill just above 22 kHz.
    const over = mean(25000, Math.min(nyquist - 1000, 45000)) - ref;
    if (over < -78 && peak(25000, Math.min(nyquist - 1000, 45000)) - ref < -70) {
      return { verdict: "upsampled", cutoffHz: Math.round(Math.min(top, 22050)), sampleRate, note: `Nothing above ${khz(Math.min(top, 22050))}: likely made from a CD-quality copy, not true hi-res` };
    }
  }
  return { verdict: "genuine", cutoffHz: Math.round(top), sampleRate, note: top >= nyquist - 600 ? "Sound reaches the top of the range" : `Sound reaches ${khz(top)} with no sharp ceiling` };
}

// Quantised picture for the website: time across, pitch up, 0 = quiet, 255 = loud.
function picture(frames: Float64Array[], sampleRate: number, seconds: number): Picture {
  const bins = FFT / 2;
  const columns = Math.min(240, frames.length);
  const data = new Uint8Array(columns * ROWS);
  for (let c = 0; c < columns; c++) {
    const from = Math.floor((c * frames.length) / columns), to = Math.max(from + 1, Math.floor(((c + 1) * frames.length) / columns));
    for (let r = 0; r < ROWS; r++) {
      const k0 = Math.floor((r * bins) / ROWS), k1 = Math.max(k0 + 1, Math.floor(((r + 1) * bins) / ROWS));
      let m = 0;
      for (let f = from; f < to; f++) for (let k = k0; k < k1; k++) m = Math.max(m, frames[f][k]);
      const v = Math.round(((dB(m) + 120) / 120) * 255);
      data[c * ROWS + r] = Math.max(0, Math.min(255, v));
    }
  }
  return { sampleRate, seconds, columns, rows: ROWS, data: Buffer.from(data).toString("base64") };
}

// Checks one file. Only FLAC is checked; anything else is "unknown".
export async function checkFile(path: string, durationS: number | null, withPicture = false): Promise<Check & { picture?: Picture }> {
  if (!/\.flac$/i.test(path)) return { verdict: "unknown", cutoffHz: null, sampleRate: null, note: "Only FLAC files are checked" };
  const { samples, sampleRate } = await decodeSlice(path, durationS);
  const frames = spectra(samples);
  const check = judge(frames, sampleRate);
  return withPicture ? { ...check, picture: picture(frames, sampleRate, samples.length / sampleRate) } : check;
}

// Whether a verdict means "not what it claims to be".
export const suspicious = (v: string | null | undefined) => v === "lossy" || v === "lossy-high" || v === "upsampled";
// Whether it's worth finding another copy for: made from a lossy file.
export const worthReplacing = (v: string | null | undefined) => v === "lossy" || v === "lossy-high";
