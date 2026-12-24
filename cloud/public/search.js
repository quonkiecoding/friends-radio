// Song search: asks Apple, then ranks the answers itself (typos, accents, covers, duplicates).
// The request goes from the friend's own device, so friends do not share one search limit.
// iPhones are redirected to the Music app there, so they fall back to other routes.
(() => {
  const LETTERS = { "ø": "o", "œ": "oe", "æ": "ae", "ß": "ss", "ł": "l", "đ": "d" };
  const plain = (t) => String(t ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[øœæßłđ]/g, (c) => LETTERS[c]).replace(/(?<=\p{L})!(?=\p{L})/gu, "i") // "P!nk"
    .replace(/['’`´]/g, "").replace(/&/g, " and ").replace(/\$/g, "s").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // Words that are not part of a title or name.
  const FILLER = new Set(["feat", "ft", "featuring"]);
  // Small words: nice if they match, but never enough to show a song, and never required.
  const OPTIONAL = new Set(["the", "a", "an", "of", "and", "et", "le", "la", "les", "un", "une", "de", "des", "du", "in", "on", "to", "by", "song", "chanson"]);
  const words = (t) => {
    const all = plain(t).split(" ").filter(Boolean);
    const kept = all.filter((w) => !FILLER.has(w));
    return kept.length ? kept : all;
  };
  // What people paste or add that no store knows: "official video", "paroles".
  const tidy = (q) => plain(q).replace(/ (official( music)? (video|audio)|clip officiel|video officielle?|lyrics( video)?|paroles)$/, "");

  // Number of typos between two words (a swap of neighbours counts as one).
  function typos(a, b) {
    let two = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
      }
      two = one; one = row;
    }
    return one[b.length];
  }

  // A near miss that is probably a typo, not just another word ("love" is not "lose").
  function typo(word, other) {
    if (word.length < 4 || /\d/.test(word)) return false;
    // The first letter is rarely wrong, except when swapped with the second.
    const start = word[0] === other[0] || (word[0] === other[1] && word[1] === other[0]) || (word.length >= 6 && word.slice(1, 3) === other.slice(1, 3));
    if (!start) return false;
    const n = typos(word, other);
    if (n > (word.length >= 8 ? 2 : 1)) return false;
    // Four letters: only a missing, extra or swapped letter.
    return word.length > 4 || other.length !== word.length || [...word].sort().join("") === [...other].sort().join("");
  }

  // One piece of a song (title, artist or album) ready to compare with typed words.
  function field(text) {
    const list = words(text);
    // "l'amour" is also found by "amour".
    for (const m of String(text ?? "").matchAll(/(?<!\p{L})(?:l|d|j|c|m|t|s|n|qu)['’](\p{L}{3,})/giu)) list.push(...words(m[1]));
    // "Jay-Z" is also found by "jayz", "AC/DC" by "acdc".
    const base = words(text), joined = [];
    for (let i = 0; i < base.length; i++) for (const n of [2, 3]) if (i + n <= base.length) joined.push(base.slice(i, i + n).join(""));
    return { list, joined };
  }

  // How well one typed word fits: 1 exact, 0.85 the start of a word, 0.7 a typo, 0 not at all.
  function fit(word, { list, joined }, last) {
    if (list.includes(word) || joined.includes(word)) return 1;
    const starts = last ? !/^\d$/.test(word) : word.length >= 3 && !OPTIONAL.has(word); // "2" is not "2011"
    if (starts && list.some((o) => o.startsWith(word))) return 0.85;
    if (last && word.length >= 4 && joined.some((o) => o.startsWith(word))) return 0.85;
    return !OPTIONAL.has(word) && list.some((o) => typo(word, o)) ? 0.7 : 0;
  }

  // Never wanted unless typed.
  const JUNK = ["karaoke", "tribute", "made famous", "originally performed", "ringtone", "8d", "nightcore", "lullaby"];
  // Other versions. These are also normal words ("Live and Let Die"), so only the
  // part in brackets, after a dash, or a concert album counts.
  const VERSIONS = ["cover", "instrumental", "remix", "live", "sped up", "slowed", "acoustic"];
  const has = (text, word) => ` ${plain(text)} `.includes(` ${word} `);

  // null means the song has nothing to do with what was typed.
  function score(query, song) {
    const full = field(song.title), artist = field(song.artist), album = field(song.album);
    let q = words(tidy(query));
    // "papa outai" is "Papaoutai".
    for (let i = 0; i + 1 < q.length; i++) {
      const one = q[i] + q[i + 1];
      const apart = [q[i], q[i + 1]].every((w) => full.list.includes(w) || artist.list.includes(w));
      const typing = i + 2 === q.length && one.length >= 5;
      if (!apart && [...full.list, ...artist.list].some((o) => o === one || (typing && o.startsWith(one)))) q.splice(i, 2, one);
    }
    if (!q.length) return null;
    const needed = q.some((w) => !OPTIONAL.has(w)) ? (w) => !OPTIONAL.has(w) : () => true;
    let total = 0, required = 0, found = 0, named = 0, inTitle = 0, inArtist = 0, asWritten = true;
    q.forEach((w, i) => {
      const last = i === q.length - 1;
      const t = fit(w, full, last), a = fit(w, artist, last);
      let best = Math.max(t, a);
      // The album helps, but only as written and never on its own.
      const onAlbum = !best && fit(w, album, last) >= 0.85;
      if (onAlbum) best = 0.4;
      total += best;
      if (t >= a && t) inTitle++; else if (a) inArtist++;
      if (!needed(w)) return;
      required++;
      if (best) found++;
      if (t || a) { named++; if (Math.max(t, a) < 0.85) asWritten = false; }
    });
    if (!named) return null;

    const complete = found === required;
    // A title in another script cannot be compared with Latin letters: trust the artist.
    const foreign = !/[a-z0-9]/.test(plain(song.title)) && inArtist > 0;
    // Without every word, only longer searches may still match on most of them.
    if (!complete && !foreign && !(required >= 3 && found / required >= 0.6)) return null;

    let points = (total / q.length) * 100 + (complete ? 40 : 0) + (asWritten ? 10 : 0);
    const bare = song.title.replace(/[([].*?[)\]]| - .*/g, " ");
    const typed = q.join(" "), name = words(bare).join(" "), by = words(song.artist).join(" ");
    if (name === typed) points += 35;
    else if (name && ` ${typed} `.includes(` ${name} `)) points += 20;
    else if (name.startsWith(typed)) points += 12;
    if (by === typed) points += 30;
    else if (by && ` ${typed} `.includes(` ${by} `)) points += 20;
    const near = by !== typed && typo(typed, by); // "the weekend" for The Weeknd
    if (near) points += 25;
    if (inTitle && inArtist) points += 10; // "stromae formidable"

    const everything = `${song.title} ${song.artist} ${song.album ?? ""}`;
    const junk = JUNK.some((v) => has(everything, v) && !has(query, v));
    const extra = (String(song.title).match(/[([].*?[)\]]| - .*/g) ?? []).join(" ");
    const concert = /\blive (at|in|from)\b|[([]live\b/i.test(song.album ?? "");
    if (junk || VERSIONS.some((v) => (has(extra, v) || (v === "live" && concert)) && !has(query, v))) points -= 45;
    if (/various artists|multi interpretes/.test(plain(song.albumArtist))) points -= 8;
    // Apple lists popular songs first: a gentle nudge between close results.
    points += 25 / (1 + (song.rank ?? 20) / 4);
    return { song, points, complete, asWritten, near, junk };
  }

  // Same song on a single, an album and a compilation is shown once.
  const same = (s) => `${words(s.title.replace(/[([](feat|ft|with)\b.*?[)\]]| - [^-]*(remaster|radio edit|single version).*|[([][^)\]]*(remaster|radio edit|single version|album version)[^)\]]*[)\]]/gi, "")).join(" ")}|${words(s.artist.split(/\s*(?:,|&| feat\.? | ft\.? )\s*/i)[0]).join(" ")}`;

  function rank(query, songs, limit = 40) {
    // Only songs that match are ever shown: an empty list beats unrelated guesses.
    let matches = songs.map((s) => score(query, s)).filter(Boolean);
    const keep = (test) => {
      const some = matches.filter(test);
      if (some.length) matches = some;
    };
    keep((e) => !e.junk); // karaoke and tributes only when there is nothing else
    keep((e) => e.complete); // every typed word, if any song has them all
    // No typo guesses when enough songs match as typed, unless Apple puts one at the very top
    // or it is nearly the artist's name ("the weekend").
    if (matches.filter((e) => e.asWritten).length >= 3) keep((e) => e.asWritten || e.near || (e.song.rank ?? 20) < 3);

    const best = new Map();
    for (const entry of matches) {
      const old = best.get(same(entry.song));
      if (!old || entry.points > old.points) best.set(same(entry.song), entry);
    }
    return [...best.values()].sort((a, b) => b.points - a.points).slice(0, limit).map((e) => e.song);
  }

  // True when some answer has every typed word in its title or artist.
  const covered = (query, songs) => songs.some((s) => score(query, { title: s.title, artist: s.artist })?.complete);

  const toSong = (t, rankAt) => ({ id: t.trackId, title: t.trackName, artist: t.artistName, album: t.collectionName, albumArtist: t.collectionArtistName, duration: t.trackTimeMillis, artwork: t.artworkUrl100, url: t.trackViewUrl, spotify: t.spotify, rank: rankAt });

  // Asks Apple with a script tag (JSONP). null means the request did not get through.
  let asked = 0;
  function script(path, term, country) {
    return new Promise((done) => {
      const name = "cb" + country + ++asked;
      const tag = document.createElement("script");
      const end = (list) => { clearTimeout(wait); window[name] = () => {}; tag.remove(); done(list); };
      const wait = setTimeout(() => end(null), 6000);
      window[name] = (data) => end(data.results);
      tag.onerror = () => end(null);
      tag.src = `https://itunes.apple.com${path}?media=music&entity=song&limit=50&country=${country}&callback=${name}&term=${encodeURIComponent(term)}`;
      document.body.append(tag);
    });
  }

  // The routes, in order. The one that worked last is tried first next time.
  const routes = [
    (term, country) => script("/search", term, country),
    // Not redirected on iPhone at the moment, but Apple could change that.
    (term, country) => script("//search", term, country),
    // Through the Happify server, which is not an iPhone.
    async (term, country, code) => {
      try {
        const r = await fetch(`/api/search?country=${country}&term=${encodeURIComponent(term)}`, { headers: { authorization: "Bearer " + encodeURIComponent(code) } });
        const data = await r.json().catch(() => ({}));
        if (r.ok) return data.results;
        problem = data.error || `status ${r.status}`;
      } catch { problem = "the Happify server did not answer"; }
      return null;
    },
  ];
  let preferred = 0;
  // What the server last said went wrong, so the page can show it.
  let problem = "";
  async function ask(term, country, code) {
    for (let n = 0; n < routes.length; n++) {
      const at = (preferred + n) % routes.length;
      const list = await routes[at](term, country, code);
      if (list) { preferred = at; return list; }
    }
    return null;
  }

  const cache = new Map();
  // Returns the best songs, [] if there are none, or null if the search could not be reached.
  async function find(query, code) {
    const typed = words(tidy(query));
    // "by" and "de" are left out of the question to Apple ("formidable de stromae").
    const useful = typed.filter((w) => !["by", "de"].includes(w));
    const term = (useful.length ? useful : typed).join(" ");
    if (!term) return [];
    if (cache.has(query)) return cache.get(query);
    let reached = false;
    const songs = [];
    const add = async (text, country) => {
      const list = await ask(text, country, code);
      if (list) reached = true;
      (list ?? []).forEach((t, i) => { if (t.trackId && t.trackName) songs.push(toSong(t, i)); });
    };
    // One after the other first, so a working route is found once and then reused.
    await add(term, "BE");
    if (!reached) return null; // every route failed: do not try them all again
    await add(term, "FR");
    if (!covered(query, songs)) await add(term, "US");
    // Probably a typo: ask for the longest words on their own and let the ranking sort it out.
    if (!covered(query, songs)) {
      const parts = [...new Set(typed)].filter((w) => w.length >= 4).sort((a, b) => b.length - a.length);
      if (typed.length > 1) for (const part of parts.slice(0, 2)) await add(part, "BE");
      // One misspelled word: ask for its beginning.
      else if (parts[0]?.length >= 5) await add(parts[0].slice(0, -2), "BE");
    }
    if (!reached) return null;
    const result = rank(query, songs);
    cache.set(query, result);
    return result;
  }

  globalThis.HappifySearch = { find, rank, problem: () => problem };
})();
