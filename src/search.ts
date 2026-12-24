export const COUNTRIES = ["BE", "FR"] as const;
export type Country = (typeof COUNTRIES)[number];

export interface Song {
  id: number;
  title: string;
  artist: string;
  album: string;
  artwork?: string;
  appleUrls: Partial<Record<Country | "US", string>>;
  // Links set by hand. A URL replaces the automatic one; null means "not available".
  fixes?: Partial<Record<Service, string | null>>;
}

export type Service = "apple-be" | "apple-fr" | "spotify" | "youtube" | "tidal";

interface ITunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName?: string;
  trackViewUrl: string;
  artworkUrl100?: string;
}

// Apple's iTunes Search API needs no key. Each country has its own store.
async function searchStore(query: string, country: Country | "US"): Promise<ITunesTrack[]> {
  const params = new URLSearchParams({ term: query, media: "music", entity: "song", limit: "25", country });
  const response = await fetch(`https://itunes.apple.com/search?${params}`);
  if (!response.ok) {
    throw new Error(`Search in ${country} failed with status ${response.status}`);
  }
  const data = (await response.json()) as { results: ITunesTrack[] };
  return data.results;
}

export async function searchSongs(query: string): Promise<Song[]> {
  const search = async (q: string) => merge(await Promise.all(COUNTRIES.map((c) => searchStore(q, c))));
  let songs = await search(query);
  // A half-typed last word can find nothing: search without it, then rank by it.
  const shorter = query.trim().split(/\s+/).slice(0, -1).join(" ");
  if (!songs.length && shorter) songs = await search(shorter);
  // Apple has no worldwide store. The US store is the backup when no Belgian or French
  // result has every typed word. It costs a call, so it is not made every time.
  const typed = words(query);
  const complete = (s: Song) => {
    const found = words(`${s.title} ${s.artist}`);
    return typed.every((w) => found.some((f) => f.startsWith(w)));
  };
  if (!songs.some(complete)) {
    const known = new Set(songs.map((s) => s.id));
    for (const t of await searchStore(query, "US")) {
      if (known.has(t.trackId)) continue;
      songs.push({ id: t.trackId, title: t.trackName, artist: t.artistName, album: t.collectionName ?? "", appleUrls: { US: t.trackViewUrl }, ...(t.artworkUrl100 ? { artwork: t.artworkUrl100 } : {}) });
    }
  }
  return rank(songs, query).slice(0, 8);
}

const words = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Best guess first: typed words found in the title or artist, with a bonus for the artist.
// Ties keep Apple's own order.
export function rank(songs: Song[], query: string): Song[] {
  const typed = words(query);
  const hits = (text: string) => {
    const found = words(text);
    return typed.filter((w) => found.some((f) => f.startsWith(w))).length;
  };
  const unwanted = /\b(karaoke|tribute|cover|instrumental)\b/i;
  const score = (s: Song) =>
    hits(`${s.title} ${s.artist}`) * 10 + hits(s.artist) * 2 + hits(s.title) -
    (unwanted.test(`${s.title} ${s.artist}`) && !unwanted.test(query) ? 15 : 0);
  return [...songs].sort((a, b) => score(b) - score(a));
}

// Finds the exact song behind an Apple Music link.
export async function lookupSong(id: number): Promise<Song | undefined> {
  const stores = await Promise.all(
    COUNTRIES.map(async (country) => {
      const response = await fetch(`https://itunes.apple.com/lookup?id=${id}&country=${country}`);
      if (!response.ok) throw new Error(`Lookup in ${country} failed with status ${response.status}`);
      const data = (await response.json()) as { results: (ITunesTrack & { wrapperType?: string })[] };
      return data.results.filter((r) => r.wrapperType === "track");
    }),
  );
  return merge(stores)[0];
}

function merge(stores: ITunesTrack[][]): Song[] {
  const songs = new Map<number, Song>();

  // Take results rank by rank, so neither country's matches come first as a block.
  for (let rank = 0; rank < 25; rank++) {
    COUNTRIES.forEach((country, i) => {
      const track = stores[i][rank];
      if (!track) return;
      const song = songs.get(track.trackId) ?? {
        id: track.trackId,
        title: track.trackName,
        artist: track.artistName,
        album: track.collectionName ?? "",
        appleUrls: {},
        ...(track.artworkUrl100 ? { artwork: track.artworkUrl100 } : {}),
      };
      song.appleUrls[country] = track.trackViewUrl;
      songs.set(track.trackId, song);
    });
  }
  return [...songs.values()];
}
