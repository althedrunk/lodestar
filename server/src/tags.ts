// Works out which file in a release is which song. It reads each file's tags (only the start
// of the file, which streams from Usenet in a moment) and compares title, track number and
// running time with the album's track list. File names are the fallback.
import { parseFile } from "music-metadata";
import type { TrackRow } from "./db.ts";
import type { Entry } from "./infinidysk.ts";
import { mountPath } from "./infinidysk.ts";
import { log, message } from "./log.ts";
import { cleanTitle, norm } from "./sources/matching.ts";

export const AUDIO = new Set(["flac", "mp3", "m4a", "aac", "ogg", "oga", "opus", "wav", "alac", "ape", "wv", "aif", "aiff"]);
export const isAudio = (name: string) => AUDIO.has(name.split(".").pop()!.toLowerCase());

export interface AudioFile {
  entry: Entry;
  path: string;            // inside the container
  title: string | null;
  artist: string | null;   // album artist where tagged, else the track artist
  album: string | null;
  disc: number | null;
  number: number | null;
  durationS: number | null;
  format: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  rgGain: number | null;   // ReplayGain track gain (dB) and peak: tagged, or measured at import
  rgPeak: number | null;
  rgSource: "tag" | "measured" | null;
}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${ms / 1000}s`)), ms)),
  ]);
}

export async function readFileInfo(entry: Entry): Promise<AudioFile> {
  const filePath = mountPath(entry.path);
  const ext = entry.name.split(".").pop()!.toLowerCase();
  const info: AudioFile = {
    entry, path: filePath, title: null, artist: null, album: null, disc: null, number: null, durationS: null,
    format: ext === "m4a" || ext === "alac" ? "m4a" : ext, bitrate: null, sampleRate: null, bitDepth: null,
    rgGain: null, rgPeak: null, rgSource: null,
  };
  try {
    const meta = await withTimeout(
      parseFile(filePath, { skipCovers: true, skipPostHeaders: true, duration: false }),
      45_000, `Reading ${entry.name}`,
    );
    info.title = meta.common.title ?? null;
    info.artist = meta.common.albumArtist ?? meta.common.artist ?? null;
    info.album = meta.common.album ?? null;
    info.disc = meta.common.discNumber ?? null;
    info.number = meta.common.trackNumber ?? null;
    info.durationS = meta.format.duration ? Math.round(meta.format.duration) : null;
    info.bitrate = meta.format.bitrate ? Math.round(meta.format.bitrate / 1000) : null;
    info.sampleRate = meta.format.sampleRate ?? null;
    info.bitDepth = meta.format.bitsPerSample ?? null;
    if (meta.format.lossless && ext !== "flac") info.format = ext;
    // Named FLAC but really an MP3 or AAC inside: go by what it is, not what it's called.
    if (ext === "flac" && meta.format.lossless === false) info.format = /^mpeg$/i.test(meta.format.container ?? "") ? "mp3" : "m4a";
    info.rgGain = meta.common.replayGainTrackGain?.dB ?? null;
    info.rgPeak = meta.common.replayGainTrackPeak?.ratio ?? null;
    if (info.rgGain != null) info.rgSource = "tag";
  } catch (error) {
    log.warn(`Couldn't read tags of ${entry.path}: ${message(error)}`);
  }
  // File names fill gaps: "06 - Karma Police.flac", "06-radiohead-karma_police.flac", "102-dreams.flac".
  const stem = entry.name.replace(/\.[^.]+$/, "");
  const lead = stem.match(/^\s*(\d{1,3})(?=\D)/);
  if (lead && info.number == null) {
    const n = Number(lead[1]);
    if (lead[1].length === 3) { info.disc ??= Math.floor(n / 100); info.number = n % 100; }
    else info.number = n;
  }
  return info;
}

const VERSION_WORDS = ["live", "demo", "remix", "mix", "instrumental", "acoustic", "karaoke", "rehearsal", "outtake", "alternate", "edit"];

// Words a catalogue adds to name the same recording another way. "Shallow (Radio Edit)" on the
// soundtrack without dialogue is the very recording called "Shallow" on the one with it. These
// only count as the same song when the running times agree as well.
const LABEL_WORDS = new Set(["radio", "edit", "edited", "single", "version", "film", "movie", "album", "original",
  "clean", "explicit", "main", "extended", "short", "from", "the"]);

function splitLabel(title: string) {
  const notes: string[] = [];
  const base = title
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (_, note: string) => { notes.push(note); return " "; })
    .replace(/\s+-\s+(.*)$/, (_, note: string) => { notes.push(note); return ""; });
  return { base: norm(base), words: norm(notes.join(" ")).split(" ").filter(Boolean) };
}

// "Shallow" and "Shallow (Radio Edit)": one title with nothing but labels added.
export function onlyRelabelled(a: string, b: string): boolean {
  const x = splitLabel(a), y = splitLabel(b);
  return !!x.base && x.base === y.base && [...x.words, ...y.words].every((w) => LABEL_WORDS.has(w));
}

function score(file: AudioFile, track: TrackRow): number {
  const want = norm(cleanTitle(track.title));
  const fromTags = file.title ? norm(cleanTitle(file.title)) : "";
  const fromName = norm(file.entry.name.replace(/\.[^.]+$/, ""))
    .replace(/^\d+\s+/, "")
    .replace(` ${norm(track.artist_name)} `.trim(), "")
    .replace(/\s+/g, " ")
    .trim();
  let s = 0;
  const have = fromTags || fromName;
  const sameLength = !!file.durationS && !!track.duration_s && Math.abs(file.durationS - track.duration_s) <= 3;
  const rawTitle = file.title || file.entry.name.replace(/\.[^.]+$/, "").replace(/^\s*\d+\s*[-._]?\s*/, "");
  if (want && have && have !== want && sameLength && onlyRelabelled(rawTitle, track.title)) {
    s += 4;
  } else if (want && have) {
    if (have === want) s += 4;
    else if (` ${have} `.includes(` ${want} `)) s += 2;
    else if (` ${want} `.includes(` ${have} `) && have.length > 3) s += 1;
    else s -= 2;
    // A remix, live take or other version of the song is a different recording.
    const wanted = new Set(want.split(" "));
    for (const word of have.split(" ")) if (VERSION_WORDS.includes(word) && !wanted.has(word)) s -= 4;
  }
  if (file.number != null) {
    if (file.number === track.number && (file.disc ?? 1) === track.disc) s += 2;
    else if (file.number === track.number) s += 1;
    else s -= 1;
  }
  if (file.durationS && track.duration_s) {
    const off = Math.abs(file.durationS - track.duration_s);
    s += off <= 3 ? 2 : off <= 10 ? 0 : -4;
  }
  return s;
}

// Pairs files with tracks, most certain first, each used once. Only confident pairs count.
export function matchFiles(files: AudioFile[], tracks: TrackRow[]): Map<string, AudioFile> {
  const pairs: Array<{ track: TrackRow; file: AudioFile; s: number }> = [];
  for (const track of tracks) for (const file of files) {
    const s = score(file, track);
    if (s >= 4) pairs.push({ track, file, s });
  }
  pairs.sort((a, b) => b.s - a.s);
  const matched = new Map<string, AudioFile>();
  const used = new Set<AudioFile>();
  for (const { track, file } of pairs) {
    if (matched.has(track.id) || used.has(file)) continue;
    matched.set(track.id, file);
    used.add(file);
  }
  return matched;
}
