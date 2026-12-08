// Volume levelling: how loud each song is, so every song can play at the same level.
// A song's ReplayGain tag is used where it has one. Otherwise its loudness is measured the way
// ReplayGain 2 does it (EBU R128: K-weighting, 400 ms blocks, gated), by decoding the whole song
// once. Every song is levelled as it's imported, before it can be played (worker.ts, imports.ts);
// a background pass catches songs from before this existed and any that couldn't be read then.
// Whether to use it is each device's choice (the website's Sound settings); the server just knows.
import { spawn } from "node:child_process";
import { parseFile } from "music-metadata";
import { all, get, now, run } from "./db.ts";
import { log, message } from "./log.ts";

const TARGET_LUFS = -18;   // ReplayGain 2's reference level
const MAX_BOOST_DB = 12;   // quiet songs are lifted, but not without limit
const PAUSE_MS = 3000;     // between songs

// The gain to play a song at, kept low enough that its loudest moment can't distort.
export function playGain(gain: number | null, peak: number | null): number | null {
  if (gain == null || !Number.isFinite(gain)) return null;
  const headroom = peak && peak > 0 ? -20 * Math.log10(peak) : Infinity;
  return Math.round(Math.min(gain, headroom, MAX_BOOST_DB) * 100) / 100;
}

// The player says when a song starts; measuring waits until it should have finished.
let playingUntil = 0;
export function notePlaying(durationS: number | null) {
  playingUntil = now() + ((durationS ?? 300) + 60) * 1000;
}

// ReplayGain tags as music-metadata reads them (FLAC, MP3, M4A alike).
export async function readGainTags(path: string) {
  const meta = await parseFile(path, { skipCovers: true, duration: false });
  return {
    gain: meta.common.replayGainTrackGain?.dB ?? null,
    peak: meta.common.replayGainTrackPeak?.ratio ?? null,
    sampleRate: meta.format.sampleRate ?? null,
    channels: meta.format.numberOfChannels ?? null,
    bits: meta.format.bitsPerSample ?? null,
  };
}

// ---------- Measuring: decode the whole song to raw PCM and meter it

// One biquad stage, per channel.
interface Stage { b: [number, number, number]; a: [number, number] }
function kWeighting(rate: number): Stage[] {
  // Coefficients for any sample rate, as libebur128 works them out.
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf: Stage = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const highPass: Stage = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [shelf, highPass];
}

// Integrated loudness (LUFS) and sample peak of raw little-endian signed PCM, fed in chunks.
export class Loudness {
  private stages: Stage[];
  private state: Float64Array[];        // per channel: x1 x2 y1 y2 for each stage
  private stepFrames: number;
  private stepSums: number[] = [];      // sum of squares per 100 ms step (all channels)
  private acc = 0; private accFrames = 0;
  private left: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private channels: number;
  private bits: number;
  peak = 0;
  constructor(rate: number, channels: number, bits: number) {
    this.channels = channels;
    this.bits = bits;
    this.stages = kWeighting(rate);
    this.state = Array.from({ length: channels }, () => new Float64Array(this.stages.length * 4));
    this.stepFrames = Math.round(rate / 10);
  }
  push(chunk: Buffer) {
    const data = this.left.length ? Buffer.concat([this.left, chunk]) : chunk;
    const bytes = this.bits / 8, frameBytes = bytes * this.channels;
    const frames = Math.floor(data.length / frameBytes);
    const scale = 2 ** (this.bits - 1);
    const counted = Math.min(this.channels, 2);   // left and right; surround channels are rare here
    for (let f = 0; f < frames; f++) {
      let sum = 0;
      for (let c = 0; c < this.channels; c++) {
        const at = f * frameBytes + c * bytes;
        const raw = bytes === 2 ? data.readInt16LE(at) : bytes === 3 ? data.readIntLE(at, 3) : bytes === 4 ? data.readInt32LE(at) : data.readInt8(at);
        let x = raw / scale;
        const ax = x < 0 ? -x : x;
        if (ax > this.peak) this.peak = ax;
        if (c >= counted) continue;
        const s = this.state[c]!;
        for (let i = 0; i < this.stages.length; i++) {
          const { b, a } = this.stages[i]!, o = i * 4;
          const y = b[0] * x + b[1] * s[o]! + b[2] * s[o + 1]! - a[0] * s[o + 2]! - a[1] * s[o + 3]!;
          s[o + 1] = s[o]!; s[o] = x; s[o + 3] = s[o + 2]!; s[o + 2] = y;
          x = y;
        }
        sum += x * x;
      }
      this.acc += sum;
      if (++this.accFrames === this.stepFrames) { this.stepSums.push(this.acc); this.acc = 0; this.accFrames = 0; }
    }
    this.left = data.subarray(frames * frameBytes);
  }
  // Blocks of 400 ms every 100 ms; gated at -70 LUFS, then 10 LU under their own average.
  lufs(): number | null {
    const blocks: number[] = [];
    for (let i = 0; i + 4 <= this.stepSums.length; i++) {
      blocks.push((this.stepSums[i]! + this.stepSums[i + 1]! + this.stepSums[i + 2]! + this.stepSums[i + 3]!) / (4 * this.stepFrames));
    }
    const loud = (ms: number) => -0.691 + 10 * Math.log10(ms);
    const above = blocks.filter((ms) => ms > 0 && loud(ms) > -70);
    if (!above.length) return null;
    const gate = loud(above.reduce((x, y) => x + y, 0) / above.length) - 10;
    const kept = above.filter((ms) => loud(ms) > gate);
    return loud(kept.reduce((x, y) => x + y, 0) / kept.length);
  }
}

// How to decode each kind of file to raw little-endian signed PCM on stdout.
function decoder(format: string, path: string, channels: number): { cmd: string; args: string[]; channels: number; bits?: number } | null {
  switch (format) {
    case "flac": return { cmd: "flac", args: ["-d", "-c", "-s", "--force-raw-format", "--endian=little", "--sign=signed", path], channels };
    // 16-bit stereo, whatever the file: mono plays on both sides anyway.
    case "mp3": return { cmd: "mpg123", args: ["-q", "-s", "-e", "s16", "--stereo", path], channels: 2, bits: 16 };
    case "m4a": return { cmd: "faad", args: ["-q", "-w", "-f", "2", "-b", "1", "-d", path], channels: Math.min(channels, 2), bits: 16 };
    default: return null;
  }
}

function measure(format: string, path: string, rate: number, channels: number, bits: number): Promise<{ gain: number; peak: number }> {
  const how = decoder(format, path, channels);
  if (!how) return Promise.reject(new Error(`Can't decode ${format} files`));
  return new Promise((resolve, reject) => {
    const meter = new Loudness(rate, how.channels, how.bits ?? bits);
    const child = spawn(how.cmd, how.args, { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    let got = 0;
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Measuring took too long")); }, 20 * 60_000);
    child.stdout.on("data", (b: Buffer) => { got += b.length; meter.push(b); });
    child.stderr.on("data", (b: Buffer) => { if (err.length < 2000) err += b.toString(); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const lufs = got ? meter.lufs() : null;
      // Decoders exit non-zero on small damage but still decode the rest; use what came out.
      if (lufs != null) resolve({ gain: Math.round((TARGET_LUFS - lufs) * 100) / 100, peak: Math.round(meter.peak * 1e6) / 1e6 });
      else reject(new Error(err.trim().split(/\n\s*\n/).pop()?.replace(/\s+/g, " ") || (got ? "Silent" : `${how.cmd} exited with ${code}`)));
    });
  });
}

export interface Level { gain: number; peak: number | null; source: "tag" | "measured" }

// A song's level: its ReplayGain tag, or measured. Throws when the file can't be read.
export async function levelOf(path: string, format: string | null): Promise<Level> {
  const tags = await readGainTags(path);
  if (tags.gain != null) return { gain: tags.gain, peak: tags.peak, source: "tag" };
  const kind = (format ?? path.split(".").pop() ?? "").toLowerCase();
  if (!tags.sampleRate || !tags.channels) throw new Error("Couldn't tell how the file is encoded");
  const m = await measure(kind === "alac" ? "m4a" : kind, path, tags.sampleRate, tags.channels, tags.bits ?? 16);
  return { ...m, source: "measured" };
}

// For imports: the level, or null (with a note in the log) so a bad read never stops an import.
// The background pass tries again later.
export async function levelSafely(path: string, format: string | null): Promise<Level | null> {
  try { return await levelOf(path, format); }
  catch (e) { log.warn(`Couldn't level ${path} yet: ${message(e)}`); return null; }
}

// ---------- The background pass over your starred songs

const save = (trackId: string, gain: number | null, peak: number | null, source: string | null) => {
  run("UPDATE files SET rg_gain = ?, rg_peak = ?, rg_source = ?, rg_at = ? WHERE track_id = ?", gain, peak, source, now(), trackId);
};

// Files that couldn't be read are tried again after a few hours (InfiniDysk may have been busy).
const failed = new Map<string, number>();

export async function levelOne(file: { track_id: string; path: string; format: string | null }): Promise<void> {
  try {
    const level = await levelOf(file.path, file.format);
    save(file.track_id, level.gain, level.peak, level.source);
  } catch (e) {
    failed.set(file.track_id, now());
    log.warn(`Couldn't level ${file.path}: ${message(e)}`);
  }
}

let running = false;
export async function levelLibrary(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      if (now() < playingUntil) break;
      for (const [id, at] of failed) if (now() - at > 6 * 3600_000) failed.delete(id);
      const next = all<{ track_id: string; path: string; format: string | null }>(
        `SELECT f.track_id, f.path, f.format FROM files f JOIN stars s ON s.track_id = f.track_id
         WHERE s.removed_at IS NULL AND f.rg_at IS NULL ORDER BY s.starred_at DESC`,
      ).find((f) => !failed.has(f.track_id));
      if (!next) break;
      await levelOne(next);
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
  } finally {
    running = false;
  }
}

export function startLevelling() {
  setTimeout(() => void levelLibrary(), 60_000);
  setInterval(() => void levelLibrary(), 2 * 60_000);
}

export const levelCounts = () => get<{ total: number; done: number; measured: number; tagged: number }>(
  `SELECT COUNT(*) AS total, COALESCE(SUM(f.rg_gain IS NOT NULL), 0) AS done,
     COALESCE(SUM(f.rg_source = 'measured'), 0) AS measured, COALESCE(SUM(f.rg_source = 'tag'), 0) AS tagged
   FROM files f JOIN stars s ON s.track_id = f.track_id WHERE s.removed_at IS NULL`)!;

// The middle of your library's gains: used for songs not measured yet, so they aren't the loud
// exception while the background pass catches up. Worked out at most every ten minutes.
let typical: { at: number; gain: number | null } = { at: 0, gain: null };
export function typicalGain(): number | null {
  if (now() - typical.at < 10 * 60_000) return typical.gain;
  const gains = all<{ rg_gain: number; rg_peak: number | null }>("SELECT rg_gain, rg_peak FROM files WHERE rg_gain IS NOT NULL")
    .map((r) => playGain(r.rg_gain, r.rg_peak)!).sort((a, b) => a - b);
  typical = { at: now(), gain: gains.length >= 5 ? Math.round(gains[Math.floor(gains.length / 2)]! * 100) / 100 : null };
  return typical.gain;
}
