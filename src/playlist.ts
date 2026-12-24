import { readFile, writeFile } from "node:fs/promises";
import { parseLink } from "./paste.ts";
import type { Service, Song } from "./search.ts";

export interface Entry extends Song {
  addedBy: string;
  addedAt: string;
}

export async function load(file: string): Promise<Entry[]> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Entry[];
  } catch (error) {
    // Only a missing file means "empty". A damaged file must not be overwritten.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function save(file: string, entries: Entry[]) {
  await writeFile(file, JSON.stringify(entries, null, 2) + "\n");
}

const key = (s: Song) => `${s.title}|${s.artist}`.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

// Returns null if the song is already in the playlist.
export function addSong(entries: Entry[], song: Song, addedBy: string): Entry[] | null {
  if (entries.some((e) => e.id === song.id || key(e) === key(song))) return null;
  return [...entries, { ...song, addedBy, addedAt: new Date().toISOString() }];
}

export function removeSong(entries: Entry[], position: number): Entry[] | null {
  if (!Number.isInteger(position) || position < 1 || position > entries.length) return null;
  return entries.filter((_, i) => i !== position - 1);
}

export const SERVICES: Service[] = ["apple-be", "apple-fr", "spotify", "youtube"];

// value: a song link, "none" (not available) or "auto" (undo). Returns null if the request is invalid.
export function fixLink(entries: Entry[], position: number, service: string, value: string): Entry[] | null {
  const entry = Number.isInteger(position) ? entries[position - 1] : undefined;
  // "apple" covers both stores: a link goes to its own store (US links count as Belgian).
  if (service === "apple") {
    if (value === "none" || value === "auto") {
      const first = fixLink(entries, position, "apple-be", value);
      return first && fixLink(first, position, "apple-fr", value);
    }
    const link = parseLink(value);
    if (!entry || link?.service !== "apple") return null;
    const fixes = { ...entry.fixes, "apple-be": undefined, "apple-fr": undefined, [link.country === "FR" ? "apple-fr" : "apple-be"]: link.url };
    return entries.map((e, i) => (i === position - 1 ? { ...e, fixes } : e));
  }
  if (!entry || !SERVICES.includes(service as Service)) return null;
  const fixes = { ...entry.fixes };
  if (value === "auto") delete fixes[service as Service];
  else if (value === "none") fixes[service as Service] = null;
  else {
    const link = parseLink(value);
    if (!link) return null;
    const found = link.service === "apple" ? `apple-${link.country.toLowerCase()}` : link.service;
    if (found !== service) return null;
    fixes[service as Service] = link.url;
  }
  return entries.map((e, i) => (i === position - 1 ? { ...e, fixes } : e));
}
