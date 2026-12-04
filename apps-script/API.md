# Wine cellar script: actions

The web address is the `API_URL` in `index.html`. GET uses `?action=...`. POST sends JSON as the body (no special headers). Every reply is JSON; on failure it has an `error` field.

| Action | Method | Sends | Writes to the Sheet? |
|---|---|---|---|
| `getAll` | GET | - | No. Returns `{wines:[...]}` |
| `getById` | GET | `id` | No |
| `add` | POST | `wine: {...}` (field names = Sheet column names) | Yes. New row. Returns `{id}` |
| `update` | POST | `id`, `wine: {...}` | Yes. Only the fields sent change (`id` and `dateAdded` never change) |
| `addQuantity` | POST | `id`, `amount` (1 to 999) | Yes. Adds bottles to an existing wine. Returns `{newQuantity}` |
| `consume` | POST | `id` | Yes. One bottle moves from quantity to quantityConsumed |
| `delete` | POST | `id` | Yes |
| `scan` | POST | `images: [{mime, data(base64)}]` (1 to 4, JPEG/PNG/WebP), `note` | **No.** Reads the images. Returns `images` (what each image is) and `wines` (each with `matches`: existing wines, same vintage, `strength` strong or possible) |
| `research` | POST | `wine: {wineName, producer, vintage, type, ...}` | **No.** Returns drink window, notes, pairings and `tags` (lines for personalNotes). Never a critic score |
| `savePhoto` | POST | `image: {mime, data}`, `name` | Saves a file in Drive folder "Wine Cellar Photos". Returns `url` |
| `chat` | POST | `systemPrompt`, `messages` | No |

## Safe flow for adding wines from an invoice or photo
1. `scan` returns a list. Nothing is saved.
2. Show the list to Tracy. For each wine she chooses: new wine, add to an existing wine (use the `matches[].id`), or skip.
3. Only after she confirms: `add` for new wines, `addQuantity` for existing ones.

## Limits (per day, change in Code.gs)
Chat 100, scans 30, research lookups 200, photos 100.

## Research rules
All research rules, the regional table and the pairings list are in `ResearchRules.gs`. Edit that file only when the rules change.
