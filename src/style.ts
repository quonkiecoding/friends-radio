// Shared look of every page: a dark music app. No outside fonts, scripts or logos.
export const STYLE = `
:root { color-scheme: dark; --bg:#0d0d0f; --panel:#161619; --raise:#232328; --ink:#f4f3f1; --soft:#9d9ca3; --line:#2a2a30; --accent:#1ed760; --on:#04150a; }
* { box-sizing: border-box; }
body { font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); max-width: 42rem; margin: auto; padding: 2rem 1rem 3rem; }
h1 { font-size: 2.2rem; line-height: 1.1; letter-spacing: -.035em; margin: 0 0 .75rem; }
h2 { font-size: 1rem; font-weight: 600; margin: 0; overflow-wrap: anywhere; }
p { margin: .25rem 0; color: var(--soft); }
a { color: var(--ink); }
input, select, button { font: inherit; color: var(--ink); background: var(--raise); border: 1px solid transparent; border-radius: .4rem; padding: .55rem .85rem; margin: .25rem .25rem .25rem 0; max-width: 100%; }
button { background: var(--accent); color: var(--on); font-weight: 700; border-radius: 2rem; padding: .55rem 1.3rem; cursor: pointer; }
button:hover { filter: brightness(1.1); }
button:disabled { opacity: .45; cursor: wait; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.card { background: var(--panel); border-radius: .75rem; padding: 1.25rem; margin: .75rem 0; }
.card.pick { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding: .6rem; margin: .4rem 0; }
.card.pick p { flex: 1 1 10rem; }
.card input:not([type=file], [type=hidden]) { width: 100%; }
.note { background: var(--raise); color: var(--ink); border-radius: .5rem; padding: .75rem 1rem; }
.ok { color: var(--accent); font-weight: 600; }
code { display: block; overflow-wrap: anywhere; background: var(--bg); border-radius: .4rem; padding: .5rem .7rem; }
.drop { display: block; text-align: center; border: 1px dashed var(--soft); border-radius: .75rem; padding: 1.5rem 1rem; cursor: pointer; margin: .6rem 0; }
.drop.over, .drop:hover, .drop:focus-within { border-color: var(--accent); }
.drop input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.danger { color: #ff8078; }
button.danger { background: #c9302a; color: #fff; }

body:has(.app) { max-width: none; padding: 0; }
.app { display: grid; grid-template-columns: 15rem minmax(0, 1fr); gap: .5rem; padding: .5rem; min-height: 100vh; }
nav, main { background: var(--panel); border-radius: .6rem; }
nav { display: flex; flex-direction: column; align-items: stretch; gap: .25rem; padding: 1.25rem .75rem; position: sticky; top: .5rem; height: calc(100vh - 1rem); }
nav strong { font-size: 1.15rem; letter-spacing: -.02em; padding: 0 .75rem 1rem; }
nav a, nav button { display: block; width: 100%; margin: 0; text-align: left; text-decoration: none; background: none; color: var(--soft); font-weight: 600; border-radius: .4rem; padding: .6rem .75rem; }
nav a:hover, nav button:hover { background: var(--raise); color: var(--ink); }
nav a.danger { margin-top: auto; color: #ff8078; }
main { padding: 1rem 1.5rem 3rem; }
.hero { display: flex; align-items: flex-end; gap: 1.5rem; margin: 1.5rem 0; }
.hero h1 { font-size: clamp(2.2rem, 6vw, 4.5rem); margin: 0; }
.cover { flex: none; display: grid; grid-template-columns: 1fr 1fr; width: 11rem; height: 11rem; background: var(--raise); border-radius: .4rem; overflow: hidden; box-shadow: 0 16px 40px #0008; }
.cover img { width: 100%; height: 100%; object-fit: cover; }
.cover img:only-child { grid-column: 1 / -1; grid-row: 1 / -1; }

.spot { position: relative; z-index: 5; max-width: 34rem; }
.search input { width: 100%; margin: 0; border-radius: 2rem; padding: .85rem 1.3rem; }
.search input:hover { border-color: var(--line); }
#hits { position: absolute; left: 0; right: 0; top: 3.7rem; max-height: 25rem; overflow-y: auto; padding: .35rem; background: var(--raise); border-radius: .6rem; box-shadow: 0 20px 50px #000a; }
#hits button { display: flex; align-items: center; gap: .75rem; width: 100%; margin: 0; padding: .4rem .5rem; text-align: left; background: none; color: var(--ink); font-weight: 500; border-radius: .4rem; }
#hits img, .thumb, .noart { width: 2.75rem; height: 2.75rem; border-radius: .25rem; object-fit: cover; background: var(--line); }
#hits span { flex: 1; min-width: 0; }
#hits b, #hits small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#hits small, #hits em { color: var(--soft); font-style: normal; }
#hits em { visibility: hidden; }
#hits button:hover, #hits [aria-selected=true] button { background: #ffffff14; }
#hits [aria-selected=true] em { visibility: visible; color: var(--accent); }

.songs { list-style: none; padding: 0; margin: 0; counter-reset: track; border-top: 1px solid var(--line); }
.songs li { counter-increment: track; display: grid; grid-template-columns: 1.75rem 2.75rem minmax(0, 1fr) auto; align-items: center; gap: 0 .9rem; padding: .5rem; border-radius: .4rem; }
.songs li:hover, .songs li:focus-within { background: #ffffff0d; }
.songs li::before { content: counter(track); color: var(--soft); text-align: right; font-variant-numeric: tabular-nums; }
.songs h2, .songs p { line-height: 1.35; margin: 0; }
.links { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .1rem .9rem; font-size: .8rem; }
.links a, .links span { color: var(--soft); text-decoration: none; }
.links a:hover { color: var(--ink); text-decoration: underline; }
.songs details { grid-column: 3 / -1; font-size: .8rem; color: var(--soft); }
summary { cursor: pointer; width: max-content; }

@media (max-width: 46rem) {
  .app { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 1fr; }
  nav { position: static; height: auto; flex-direction: row; flex-wrap: wrap; align-items: center; padding: .75rem; }
  nav strong { width: 100%; padding-bottom: .25rem; }
  nav a, nav button { width: auto; }
  nav a.danger { margin: 0 0 0 auto; }
  main { padding: .75rem .75rem 2rem; }
  .hero { gap: 1rem; }
  .cover { width: 6rem; height: 6rem; }
  .songs li { grid-template-columns: 1.25rem 2.75rem minmax(0, 1fr); }
  .links, .songs details { grid-column: 3; justify-content: flex-start; }
}
.meta { min-width: 0; }
.cover > .thumb { border-radius: 0; }

/* Motion: pages cross-fade, the header and rows rise in, controls ease. */
@view-transition { navigation: auto; }
@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
@keyframes fade { from { opacity: 0; } }
@keyframes pop { from { opacity: 0; transform: translateY(-6px) scale(.98); } }
nav { animation: fade .6s ease both; }
.hero, .spot, .note, .card { animation: rise .55s cubic-bezier(.2,.7,.2,1) both; }
.spot { animation-delay: .08s; }
.cover { transition: transform .35s ease, box-shadow .35s ease; }
.cover:hover { transform: scale(1.04) rotate(-1deg); box-shadow: 0 24px 60px #000b; }
.songs li { animation: rise .5s cubic-bezier(.2,.7,.2,1) both; animation-delay: calc(.15s + var(--i, 0) * 55ms); transition: background .2s ease; }
.songs .thumb { transition: transform .25s ease; }
.songs li:hover .thumb { transform: scale(1.1); }
#hits { animation: pop .2s ease-out; transform-origin: top; }
#hits form { animation: fade .3s ease both; }
details[open] > form { animation: pop .25s ease-out; }
button, nav a, .links a, input, #hits button { transition: background .2s, color .2s, transform .15s, filter .2s, border-color .2s; }
button:active { transform: scale(.96); }
nav button:active, #hits button:active { transform: none; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } @view-transition { navigation: none; } }
nav small { display: block; font-size: .72rem; font-weight: 400; opacity: .7; }

/* Sidebar buttons sit on a darker fill. */
nav a, nav button { background: #08090a; }
nav a:hover, nav button:hover { background: #000; color: var(--accent); }
.hero h1 { overflow-wrap: anywhere; }
main { background: linear-gradient(#17301f, var(--panel) 22rem); }
ol { padding-left: 1.2rem; color: var(--soft); }
ol b { color: var(--ink); }
.links a { padding: .2rem .6rem; border-radius: 2rem; background: #ffffff0d; transition: background .2s, transform .2s; }
.links a:hover { background: #ffffff1f; transform: translateY(-2px); text-decoration: none; }
.songs .thumb { transition: transform .25s; } .songs li:hover .thumb { transform: scale(1.1) rotate(-2deg); }
button { transition: transform .15s, filter .2s; } button:active { transform: scale(.95); }
@media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } }
`;
