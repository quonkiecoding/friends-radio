// Maker's credit. The picture is the current one on X, fetched through unavatar.io.
// If that fails, avatar.png next to this file is used, and otherwise the logo.
document.head.insertAdjacentHTML("beforeend", "<style>.credit{display:flex;align-items:center;gap:.7rem;margin-top:1.5rem;padding:.7rem;border-radius:1rem;background:#ffffff0d;border:1px solid #ffffff14;color:#fff;text-decoration:none;font:600 .85rem system-ui;transition:.2s}.credit:hover{background:#ffffff1a;transform:translateY(-2px)}.credit img{width:2.8rem;height:2.8rem;border-radius:50%;object-fit:cover;border:2px solid #1ed760}.credit small{display:block;color:#a7a7a7;font-weight:400}.via{display:block;margin-top:.35rem;text-align:right;color:#6a6a6a;font:400 .68rem system-ui}</style>");
(document.getElementById("credit") || document.body).insertAdjacentHTML("beforeend", '<a class="credit" href="https://x.com/quonkies" target="_blank" rel="noopener"><img src="https://unavatar.io/x/quonkies" alt="quonkies"><span>Made by @quonkies<small>Engine version v1.0.0</small></span></a><a class="via" href="https://unavatar.io" target="_blank" rel="noopener">picture via unavatar.io</a>');
{
  const picture = document.querySelector(".credit img"), spare = ["/avatar.png", "/logo.png"];
  picture.onerror = () => { if (spare.length) picture.src = spare.shift(); };
}
