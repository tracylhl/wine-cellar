# wine-cellar
wine cellar manager

- `index.html`: the website (GitHub Pages).
- `apps-script/Code.gs`: backend code. Copy it into Google Apps Script by hand (see the header comment). Never put API keys in this repo.

See `apps-script/API.md` for what the backend can do.

## Page "last updated" time
The footer shows when the page was uploaded. It comes from `data-built` on the `<time id="buildStamp">` line near the end of `index.html`. Update it on every push, in UTC, for example `date -u +%Y-%m-%dT%H:%M:00Z`. The page shows it in the viewer's own time zone.
