// Why an import failed, in plain words. The worker and the import scanner keep the technical
// message (InfiniDysk's own, mostly); this reads it for the Health tab on the Import page. The
// original stays available there, so nothing is hidden when the plain version is a guess.
import { compressedFile } from "./infinidysk.ts";

export type ReasonKind =
  | "expired" | "password" | "packed-extra" | "packed-songs" | "wrong-format" | "no-music" | "no-match"
  | "fake-flac" | "slow" | "gone" | "no-nzb" | "unreachable" | "other";
export interface Reason {
  kind: ReasonKind;
  title: string;
  detail: string;
  again: boolean;   // whether the same copy could work on another go
}

const FORMATS: Record<string, string> = { M4A: "AAC", MPEG: "MP3" };

export function explain(raw: string | null | undefined): Reason {
  const text = String(raw ?? "").replace(/^InfiniDysk: /, "").trim();

  const packed = compressedFile(text);
  if (packed?.extra) return {
    kind: "packed-extra", again: true, title: "A small extra file got in the way",
    detail: `The songs may well be fine, but ${packed.name} was compressed and InfiniDysk turned the whole lot away over it. Lodestar has InfiniDysk skip files like that now, so another go could work.`,
  };
  if (packed || /is compressed inside its archive/.test(text)) return {
    kind: "packed-songs", again: false, title: "The songs are compressed inside the archive",
    detail: "Songs stream straight from Usenet, which only works when the archive stores them as they are. This copy will never play; a different one can.",
  };
  if (/archive is encrypted|has no password|wrong password|password.protected/i.test(text)) return {
    kind: "password", again: false, title: "It's locked with a password",
    detail: "Whoever posted it locked the archive and the NZB doesn't include the password, so nothing can open it.",
  };
  if (/missing articles|missing on every provider|lacks segments|taken down/i.test(text)) return {
    kind: "expired", again: true, title: "Parts of it are gone from Usenet",
    detail: "Posts lose pieces as they age or get taken down, and your providers no longer have all of this one. Another go rarely helps; a different copy usually does.",
  };
  const format = text.match(/^It was (.+?), not (.+)$/);
  if (format) return {
    kind: "wrong-format", again: false, title: `It turned out to be ${FORMATS[format[1].toUpperCase()] ?? format[1]}`,
    detail: `You asked for ${format[2]} only, so Lodestar turned it away.`,
  };
  if (/no music in it|^None of the 0 files/.test(text)) return {
    kind: "no-music", again: true, title: "There was no music in it",
    detail: "It imported, but there wasn't a single song file inside.",
  };
  if (/^None of (the \d+|its) files|couldn't be matched/.test(text)) return {
    kind: "no-match", again: false, title: "It didn't hold your songs",
    detail: "It imported fine, but none of its files matched the songs you starred. It's probably a different album or edition.",
  };
  if (/failed the FLAC check/.test(text)) return {
    kind: "fake-flac", again: false, title: "Its FLACs weren't really lossless",
    detail: "They look like they were made from an MP3 or AAC, so they'd be no better than the copy you have.",
  };
  if (/took too long/.test(text)) return {
    kind: "slow", again: true, title: "It took too long",
    detail: "InfiniDysk was still working on it after three hours, so Lodestar gave up. It may have been busy.",
  };
  if (/left InfiniDysk|Never reached InfiniDysk|reported no folder/.test(text)) return {
    kind: "gone", again: true, title: "InfiniDysk lost track of it",
    detail: "It disappeared before it finished. It may have been removed there, or InfiniDysk may have restarted.",
  };
  if (/^Fetching the NZB|did not return an NZB/.test(text)) return {
    kind: "no-nzb", again: true, title: "The indexer didn't hand it over",
    detail: "Lodestar found it, but couldn't fetch its NZB. The indexer may have been down, or you may have hit its daily limit.",
  };
  if (/ failed: |fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|timeout|timed out| answered 5\d\d/i.test(text)) return {
    kind: "unreachable", again: true, title: "Something didn't answer in time",
    detail: "InfiniDysk or another service couldn't be reached at that moment. Another go should be fine once it's back.",
  };
  return {
    kind: "other", again: true, title: "InfiniDysk couldn't import it",
    detail: "This isn't a failure Lodestar recognises. The full message is under Technical details.",
  };
}
