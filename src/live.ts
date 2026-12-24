// The Spotlight-style search box: results appear under it while typing.
export const SPOTLIGHT = `<div class="spot">
<form class="search" action="/search" role="search">
<input name="q" required autocomplete="off" placeholder="Search songs and artists, or paste a link" role="combobox" aria-expanded="false" aria-controls="hits" aria-label="Search songs and artists">
</form><div id="hits" role="listbox" hidden></div><p id="status" aria-live="polite"></p></div>
<script>
const input = document.querySelector(".search input"), hits = document.getElementById("hits"), status = document.getElementById("status");
const cache = new Map();
let timer, active = 0, asked = "";

function close() { hits.hidden = true; input.setAttribute("aria-expanded", "false"); }
function select(i) {
  const rows = [...hits.children];
  if (!rows.length) return;
  active = (i + rows.length) % rows.length;
  rows.forEach((row, n) => row.setAttribute("aria-selected", n === active));
  rows[active].scrollIntoView({ block: "nearest" });
}
function add(tag, parent, text) {
  const el = parent.appendChild(document.createElement(tag));
  if (text) el.textContent = text;
  return el;
}
function show(songs) {
  hits.replaceChildren();
  for (const song of songs) {
    const row = add("form", hits);
    row.method = "post"; row.action = "/add"; row.setAttribute("role", "option");
    const key = add("input", row); key.type = "hidden"; key.name = "key"; key.value = song.key;
    const button = add("button", row);
    const art = add("img", button); art.alt = ""; if (song.artwork) art.src = song.artwork;
    const text = add("span", button);
    add("b", text, song.title);
    add("small", text, song.artist + (song.album ? " · " + song.album : ""));
    add("em", button, "Add");
  }
  hits.hidden = !songs.length;
  input.setAttribute("aria-expanded", String(songs.length > 0));
  status.textContent = songs.length ? "" : "No songs found yet. Keep typing.";
  select(0);
}
input.addEventListener("input", () => {
  clearTimeout(timer);
  const q = input.value.trim();
  asked = q;
  close();
  status.textContent = "";
  if (q.length < 3) return;
  if (cache.has(q)) return show(cache.get(q));
  timer = setTimeout(async () => {
    status.textContent = "Searching…";
    try {
      const response = await fetch("/suggest?q=" + encodeURIComponent(q));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      cache.set(q, data);
      if (q === asked) show(data);
    } catch (error) {
      if (q === asked) status.textContent = error.message;
    }
  }, 700);
});
input.addEventListener("keydown", (event) => {
  if (event.key === "Escape") return close();
  if (hits.hidden) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); select(active + (event.key === "ArrowDown" ? 1 : -1)); }
  if (event.key === "Enter") { event.preventDefault(); hits.children[active].requestSubmit(); }
});
document.addEventListener("click", (event) => { if (!event.target.closest(".spot")) close(); });
</script>`;
