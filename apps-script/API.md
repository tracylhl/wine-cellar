# Wine cellar script: actions

The web address is the `API_URL` in `index.html`. Every action is a POST with JSON as the body (no special headers). GET returns no data. Every reply is JSON; on failure it has an `error` field.

## Access
The address is public, so every request carries a secret in its body. Both live in Script properties, never in this repo.

| Field | Script property | Allows |
|---|---|---|
| `passcode` | `APP_PASSCODE` | Every action |
| `token` | `RESEARCH_TOKEN` (the research task reads it from `WINE_RESEARCH_TOKEN`) | `pending` and `applyResearch` only |

A value shorter than 16 characters counts as not set. A refused request returns `locked: true`.

| Action | Method | Sends | Writes to the Sheet? |
|---|---|---|---|
| `getAll` | POST | - | No. Returns `{wines:[...]}` |
| `getById` | POST | `id` | No |
| `pending` | POST | - | No. Wines with `researchStatus` = "needs research", with the facts a researcher needs |
| `add` | POST | `wine: {...}` (field names = Sheet column names) | Yes. New row. Returns `{id}` |
| `update` | POST | `id`, `wine: {...}` | Yes. Only the fields sent change (`id` and `dateAdded` never change) |
| `addQuantity` | POST | `id`, `amount` (1 to 999) | Yes. Adds bottles to an existing wine. Returns `{newQuantity}` |
| `consume` | POST | `id` | Yes. One bottle moves from quantity to quantityConsumed |
| `delete` | POST | `id` | Yes |
| `scan` | POST | `images: [{mime, data(base64)}]` (1 to 4, JPEG/PNG/WebP), `note` | **No.** Reads the images. Returns `images` (what each image is) and `wines` (each with `matches`: existing wines, same vintage, `strength` strong or possible) |
| `applyResearch` | POST | `id`, `fields`, `notes`, `status` | Narrow write, see below |
| `savePhoto` | POST | `image: {mime, data}`, `name` | Saves a file in Drive folder "Wine Cellar Photos". Returns `url` |
| `chat` | POST | `systemPrompt`, `messages` | No |

## Research is done by a weekly Claude task, not by this script
1. The scan saves new wines with `researchStatus` = "needs research".
2. The weekly task calls `pending`, researches each wine with the saved skill, then calls `applyResearch`.
3. `applyResearch` can only: touch a wine that is still "needs research"; fill fields that are **blank**; append to `personalNotes`; set the status to "needs review" (default) or "researched". It cannot change quantities, delete or touch any other wine.
4. Allowed fields: `drinkWindowStart`, `drinkWindowEnd` (years 1900 to 2200), `personalScore`, `communityScore` (0 to 100), `windowSource`, `tastingNotes`, `foodPairings`, `region`, `subRegion`, `country`, `appellation`, `varietal`, `type`.
5. The page shows a "Needs research" or "Review research" tag. Tracy taps "Mark reviewed" on a card (sets "researched").

To queue any older wine for research, type `needs research` in its `researchStatus` cell.

## Safe flow for adding wines from an invoice or photo
1. `scan` returns a list. Nothing is saved.
2. Show the list to Tracy. For each wine she chooses: new wine, add to an existing wine (use the `matches[].id`), or skip.
3. Only after she confirms: `add` for new wines, `addQuantity` for existing ones.

## Limits (per day, change in Code.gs)
Chat 100, scans 30, photos 100.
