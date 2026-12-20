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

The stable release line checks GitHub’s public `releases/latest` endpoint in the browser. When staging the page, refresh the fallback version and release notes URL together in `site/index.html` so they also work without JavaScript or when GitHub is rate-limited.

Pages serves the staged files at the root of `gh-pages`. Keep `.nojekyll` and preserve the existing `CNAME` on that branch. Publishing and configuring Pages require separate approval. GitHub’s repository social preview is a separate manual upload of `media/pi-hand-social.png` in Settings → General.
