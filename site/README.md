# Project page

Preview from the repository root. Stage only the public files, not the guides or SVG social source:

```sh
preview=$(mktemp -d)
page="$preview/pi-hand"
mkdir "$page"
cp site/index.html site/demo.png site/demo.webm site/demo.mp4 \
  media/pi-hand-icon.svg media/pi-hand-icon.png media/pi-hand-social.png "$page/"
touch "$page/.nojekyll"
python3 -m http.server 8736 --bind 127.0.0.1 --directory "$preview"
```

Open <http://127.0.0.1:8736/pi-hand/>. Check keyboard navigation, narrow and wide layouts, the silent video and the social PNG. The poster, VP9 WebM and H.264 MP4 come from `media/demo.gif`; refresh all three when the recording changes. Keep asset paths relative; only the canonical and social URLs target the production site.

Proposed Pages source, following OKFlight: the **contents** of the staged `pi-hand/` directory at the root of `gh-pages`. Include `.nojekyll` (a shell `*` skips dotfiles). No project CNAME. Verify the live URL before merging the README link so it never points to a missing page. Publishing and configuring Pages require separate approval. GitHub’s repository social preview is a separate manual upload of `media/pi-hand-social.png` in Settings → General.
