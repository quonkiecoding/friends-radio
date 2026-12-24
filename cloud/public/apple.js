// A guided walk through Apple's own "Transfer Music" tool, one step per screen.
// appleGuide({ owner, spotify, apple, save }): owner = it is your Spotify playlist; save(link) stores the Apple link.
document.head.insertAdjacentHTML("beforeend", `<style>
.guide{width:min(27rem,calc(100% - 1.5rem));max-height:calc(100dvh - 1.5rem);overflow:auto;border:1px solid #ffffff1f;border-radius:1.3rem;background:#19191c;color:#fff;padding:1.3rem;font:15px/1.5 system-ui,sans-serif}
.guide::backdrop{background:#000b;backdrop-filter:blur(4px)}.guide h2{margin:.8rem 0 .4rem;font-size:1.35rem;line-height:1.25}.guide p{color:#c4c4c4;margin:.5rem 0}.guide b{color:#fff}
.guide .bar{display:flex;align-items:center;gap:.3rem}.guide .bar i{flex:1;height:.3rem;border-radius:1rem;background:#ffffff1f;transition:.3s}.guide .bar i.on{background:#fa57c1}
.guide button,.guide a.go{display:block;width:100%;box-sizing:border-box;margin:.45rem 0;padding:.8rem 1rem;border:0;border-radius:2rem;background:#fa57c1;color:#1c0012;font:700 1rem system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer}
.guide .alt{background:#ffffff14;color:#fff}.guide .bar button{width:auto;margin:0 0 0 .6rem;padding:.2rem .7rem}
.guide input{width:100%;box-sizing:border-box;margin:.45rem 0;padding:.8rem 1rem;border-radius:2rem;border:1px solid #ffffff33;background:#0008;color:#fff;font:inherit}
.guide .nav{display:flex;gap:.5rem;margin-top:.8rem}.guide [role=alert]{color:#ff8085}
</style>`);

function appleGuide({ owner = false, spotify, apple, save } = {}) {
  const key = owner ? "apple-owner" : "apple-friend";
  const box = document.createElement("dialog");
  box.className = "guide";
  box.onclose = () => box.remove();
  document.body.append(box);
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const text = (html) => make("p", { innerHTML: html });
  const open = (label, href, alt) => make("a", { textContent: label, href, target: "_blank", rel: "noopener", className: alt ? "go alt" : "go" });
  const button = (label, onclick, alt) => make("button", { textContent: label, onclick, type: "button", className: alt ? "alt" : "" });

  // The step is remembered, so switching to Settings or Spotify and back does not lose your place.
  let device, step = 0;
  try { ({ device, step = 0 } = JSON.parse(localStorage.getItem(key)) || {}); } catch {}
  const go = (to) => {
    step = to;
    try { localStorage.setItem(key, JSON.stringify({ device, step })); } catch {}
    draw();
  };

  const how = {
    phone: {
      sync: "On your iPhone or iPad, open <b>Settings → Apps → Music</b> and switch <b>Sync Library</b> on.",
      start: "In the same screen, tap <b>Transfer Music from Other Music Services</b>.",
    },
    computer: {
      sync: "Make sure <b>Sync Library</b> is on for your Apple Music account. On iPhone it is under <b>Settings → Apps → Music</b>.",
      start: "Open Apple Music on the web and sign in. Click your <b>profile button</b> (bottom left), then <b>Transfer Music</b>.",
    },
    android: {
      sync: "Open the <b>Apple Music</b> app, go to its <b>Settings</b> and make sure <b>Sync Library</b> is on.",
      start: "In those settings, tap <b>Transfer Music from Other Music Services</b>.",
    },
  };

  function steps() {
    const d = how[device];
    const list = [
      ["Turn on Sync Library", [text(d.sync), text("You need an Apple Music subscription.")]],
    ];
    if (!owner) list.unshift(["Make your own copy in Spotify", [
      text("Apple copies playlists <b>you made</b>. Open the shared playlist, select all its songs and choose <b>Add to playlist → New playlist</b>. This is easiest in Spotify on a computer."),
      ...(spotify ? [open("Open the Spotify playlist", spotify, true)] : []),
      text("Is it already your own playlist? Just press Next."),
    ]]);
    list.push(
      ["Start the transfer", [text(d.start), ...(device === "computer" ? [open("Open Apple Music", "https://music.apple.com", true)] : [])]],
      ["Pick your playlist", [text("Choose <b>Spotify</b> and sign in. Select <b>only your playlist</b>, then press <b>Add to Library</b>.")]],
      ["Check the result", [text("If you see <b>Some Music Needs Review</b>, pick the right version of each song. Then the playlist is in your library.")]],
    );
    if (owner) {
      const input = make("input", { placeholder: "https://music.apple.com/…", value: apple || "", ariaLabel: "Apple Music playlist link" });
      const problem = make("p", { role: "alert" });
      const keep = button("Save and show it to friends", async () => {
        const link = input.value.trim();
        if (!link.startsWith("https://music.apple.com/")) return (problem.textContent = "Paste a link that starts with https://music.apple.com/");
        keep.disabled = true;
        try { await save(link); apple = link; go(list.length + 1); }
        catch (e) { problem.textContent = e.message; keep.disabled = false; }
      });
      list.push(["Share it with friends", [text("In Apple Music, open the new playlist, press <b>⋯</b>, then <b>Share → Copy Link</b>. Paste it here."), input, keep, problem]]);
    }
    return list;
  }

  function draw() {
    const close = button("✕", () => box.close(), true);
    close.ariaLabel = "Close";
    const bar = make("div", { className: "bar" });
    if (!device) {
      bar.append(make("span", { style: "flex:1" }), close);
      const pick = (d) => () => { device = d; go(0); };
      box.replaceChildren(bar, make("h2", { textContent: owner ? "Copy your playlist to Apple Music" : "Get this playlist in Apple Music" }),
        ...(!owner && apple ? [text("Easiest: open the ready-made playlist."), open("Open in Apple Music", apple), text("Or make your own copy. What are you using?")] : [text("About 3 minutes. What are you using?")]),
        button("iPhone or iPad", pick("phone"), true), button("Computer", pick("computer"), true), button("Android", pick("android"), true));
      return;
    }
    const list = steps();
    step = Math.min(step, list.length);
    bar.append(...list.map((_, i) => make("i", { className: i <= step ? "on" : "" })), close);
    const nav = make("div", { className: "nav" });
    nav.append(button("Back", () => { if (step) return go(step - 1); device = undefined; go(0); }, true));
    if (step === list.length) {
      // Finished: start from the beginning next time.
      try { localStorage.removeItem(key); } catch {}
      box.replaceChildren(bar, make("h2", { textContent: "Done 🎉" }), text(owner && apple ? "Friends now see your Apple Music playlist on the main page." : "Your playlist is in Apple Music."),
        text("New songs are not copied by themselves. Add them in Apple Music with the link next to the song."), button("Close", () => box.close()));
      return;
    }
    const [title, parts] = list[step];
    // The owner's last step moves on by saving, not with Next.
    if (!(owner && step === list.length - 1)) nav.append(button(step === list.length - 1 ? "Finish" : "Next", () => go(step + 1)));
    box.replaceChildren(bar, make("h2", { textContent: `${step + 1}. ${title}` }), ...parts, nav);
  }
  draw();
  box.showModal();
}
