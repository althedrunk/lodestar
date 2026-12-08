// Rules for telling which Usenet release is the album we want, tested on real indexer
// results.

export function norm(text: unknown): string {
  return String(text ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Catalogue titles carry edition notes that release names don't: "Rumours (Super Deluxe)",
// "Dreams (2004 Remaster)". Those come off before matching.
const EDITION_NOTE = /\s*[([][^)\]]*\b(remaster(ed)?|deluxe|edition|expanded|anniversary|reissue|bonus|mono|stereo|explicit|album version|lp version|special|collector'?s?)\b[^)\]]*[)\]]/gi;
const EDITION_TAIL = /\s+-\s+[^-]*\b(remaster(ed)?|edition|version|mono|stereo)\b.*$/i;

// Soundtrack notes come off too: "The Greatest Showman (Original Motion Picture Soundtrack)"
// is released as "The Greatest Showman", "... OST" or with the note spelt differently.
const SOUNDTRACK_NOTE = /\s*[([][^)\]]*\b(soundtrack|motion picture|original score|original cast|music from|ost)\b[^)\]]*[)\]]/gi;

export function cleanTitle(title: string): string {
  const cleaned = title.replace(EDITION_NOTE, "").replace(SOUNDTRACK_NOTE, "").replace(EDITION_TAIL, "").trim();
  return cleaned || title;
}

const YEAR = /^(?:19|20)\d\d\s+/;

// Words that may follow an album's title in a release name without making it another
// album: years, formats, sources, editions and the like. Anything else ("The Remixes",
// "Live", "Demos") means a different record.
const NOISE = new Set(`
  flac mp3 aac alac m4a ogg opus wav web webflac webdl cd cds cdm cdr vinyl lp ep single dvd sacd bd bluray hdtracks qobuz tidal
  deezer amazon itunes 16bit 24bit 16 24 bit bits 44 48 88 96 176 192 1 khz kbps 320 256 192 v0 v2 vbr cbr lossless
  hires hi res remaster remastered remasters deluxe edition expanded anniversary reissue retail proper repack
  japan japanese jp us uk eu import limited special collectors bonus tracks track version mono stereo
  atmos dolby surround mqa digital release official album full complete lossy original x264 xpost iso
  ost soundtrack motion picture score cast
`.trim().split(/\s+/));

// Catalogue numbers like CID8041 or 533806 also count, but not a lone "2" (a sequel).
const isNoise = (token: string | undefined) =>
  token === undefined || NOISE.has(token) || /^\d{3,}$/.test(token) || (/\d/.test(token) && /[a-z]/.test(token));

// "Artist - Album (1997) [FLAC]" and "(1997).Artist.-.Album" style names: the release must
// start with the artist and continue with the album, so "AM" does not match "Whatever People
// Say I Am", and the album must not run on into another title.
// Compilations and soundtracks: the catalogue calls the artist "Various Artists", but
// releases are named after the performers or "VA", or carry the title alone.
const VARIOUS = new Set(["various artists", "various", "va", "verschiedene interpreten", "artistes divers"]);
export const isVarious = (artist: string) => VARIOUS.has(norm(artist));
const GROUP = /,|&|\band\b|\bfeat|\bft\b|\bwith\b|\bva\b|various|\bcast\b|ensemble|soundtrack|\bost\b|orchestra/i;

// The album's title, then nothing or only years, formats and the like.
function titleFits(rest: string, t: string): boolean {
  const r = rest.trim().replace(YEAR, "");
  if (r === t) return true;
  return r.startsWith(`${t} `) && isNoise(r.slice(t.length).trim().split(" ")[0]);
}

export function releaseMatches(release: string, artist: string, album: string): boolean {
  const n = norm(release).replace(YEAR, "");
  const a = norm(artist);
  const t = norm(album);
  if (!a || !t) return false;
  const variants = new Set([a, a.replace(/^the /, ""), `the ${a}`]);
  for (const v of variants) {
    if (!(n === v || n.startsWith(`${v} `))) continue;
    if (titleFits(n.slice(v.length), t)) return true;
  }
  if (isVarious(artist)) {
    // "Hugh Jackman, Zendaya - The Greatest Showman (...)", "VA - Title", "Various.Artists.-.Title"
    // or just "The Greatest Showman (2017) [FLAC]": the title must follow a separator or lead.
    if (titleFits(n, t)) return true;
    const parts = release.split(/\s+-\s+|\.-\.|_-_/);
    // Whoever is named in front must look like a group of performers ("Hugh Jackman, Zendaya
    // & ..."), "VA" or a cast: one other artist's name there means their cover version.
    if (parts.length < 2 || !GROUP.test(parts[0].replace(/[._]/g, " "))) return false;
    for (let i = 1; i < parts.length; i++) if (titleFits(norm(parts.slice(i).join(" ")), t)) return true;
  }
  return false;
}

// Scene names (Artist-Title-WEB-2016-GROUP) always say FLAC when they are; one without it is MP3.
export const sceneMp3 = (title: string) =>
  /-(19|20)\d\d-[a-z0-9_]+$/i.test(title.trim()) && !/\s[-–]\s/.test(title) && !/\bflac\b|lossless|24\s*bit/i.test(title);

export interface FormatGuess { format: "flac" | "mp3" | "m4a" | null; bitrate: number | null; hires?: boolean }

// The release name says the format most of the time; otherwise its size over the album's
// running time gives the bitrate (lossless CD audio runs at roughly 700-1000 kbps).
export function guessFormat(title: string, size: number | null, seconds: number | null, categories: number[]): FormatGuess {
  const t = title.toLowerCase();
  const kbps = size && seconds ? Math.round((size * 8) / seconds / 1000) : null;
  if (/24\s*bit|24[ ._-]?(44|48|88|96|176|192)\b|hi[ .-]?res/.test(t)) return { format: "flac", bitrate: null, hires: true };
  if (/\bflac\b|lossless|\balac\b/.test(t)) return { format: "flac", bitrate: null };
  const mp3 = t.match(/\b(320|256|224|192|160|128|v0|v2)\b/);
  if (/\bmp3\b/.test(t) || mp3) {
    const named = mp3 ? ({ v0: 245, v2: 190 } as Record<string, number>)[mp3[1]] ?? Number(mp3[1]) : null;
    return { format: "mp3", bitrate: named ?? (kbps ? Math.min(kbps, 320) : null) };
  }
  if (/\b(aac|m4a)\b/.test(t)) return { format: "m4a", bitrate: kbps ? Math.min(kbps, 320) : null };
  // Scene names (Artist-Title-WEB-2016-GROUP) always say FLAC when they are; without it
  // they're MP3. Size can't tell here: a single's artwork and extras make it look lossless.
  if (sceneMp3(title)) return { format: "mp3", bitrate: kbps ? Math.min(kbps, 320) : 320 };
  if (kbps) return kbps > 500 ? { format: "flac", bitrate: null } : { format: "mp3", bitrate: Math.min(kbps, 320) };
  if (categories.includes(3040)) return { format: "flac", bitrate: null };
  return { format: null, bitrate: null };
}

// Lower is better: CD-quality FLAC, then hi-res FLAC (big, little gain on a phone), then MP3.
// Lower is better. "lossless" (the default) prefers CD-quality FLAC, then hi-res, then MP3;
// "hires" puts hi-res first; "compact" prefers good MP3s (smaller, quicker on mobile data).
export const formatRank = (g: { format: string | null; bitrate: number | null; hires?: boolean }, choice = "lossless") => {
  const mp3 = (320 - (g.bitrate || 192)) / 1000;
  if (choice === "compact") {
    if (g.format === "mp3" || g.format === "m4a") return (g.bitrate ?? 192) >= 256 ? mp3 : 2 + mp3;
    return g.format === "flac" ? (g.hires ? 1.6 : 1.5) : 3;
  }
  if (choice === "hires") return g.format === "flac" ? (g.hires ? 0 : 1) : g.format === "mp3" ? 2 + mp3 : 3;
  return g.format === "flac" ? (g.hires ? 1 : 0) : g.format === "mp3" ? 2 + mp3 : 3;
};

const EDITION = /\b(deluxe|expanded|anniversary|box ?set|bonus|super ?deluxe|collectors?|special edition|[2-9] ?cds?|[2-9]cd|[2-9] ?discs?|live)\b/;

// Standard editions first: a deluxe or multi-disc release, or one far bigger than the
// album's running time suggests, holds bonus discs; one far smaller is incomplete.
export function editionPenalty(release: string, albumTitle: string, size: number | null, format: string | null, seconds: number | null): number {
  let penalty = 0;
  const n = norm(release).replace(/(\d) cd/g, "$1cd");
  if (EDITION.test(n) && !EDITION.test(norm(albumTitle))) penalty += 2;
  if (size && seconds) {
    const bytesPerSecond = format === "flac" ? 110_000 : format === "mp3" ? 40_000 : null;
    const ratio = bytesPerSecond ? size / (seconds * bytesPerSecond) : null;
    if (ratio && ratio > 2.2) penalty += 2;
    if (ratio && ratio < 0.5) penalty += 3;
  }
  return penalty;
}
