# How to add a recipe to the book

Read this, `kitchen.json` and one existing recipe (`recipes/miso-chicken-ramen.json`) before you start.

## Files to write
1. `recipes/<slug>.json`: the recipe (format below). Slug: short, lowercase, words joined by `-`.
2. `art/<slug>.svg`: the drawing (see "Drawing").
3. Add the slug to the start of the array in `recipes/index.json`.

Don't touch any other file, and don't run commands, commit or push: the worker checks the files, commits and pushes.

## Write it for his kitchen
- **No oven.** He has a stovetop, a microwave, a Ninja Foodi 7-in-1 (air fryer, bake/roast, pressure cooker) and a Vitamix. Turn oven steps into Foodi bake/air fry ones: about 15–20 °C lower and a bit shorter than the oven, one basket at a time (about 6 rolls, 2 chicken breasts or 400 g of veg). Use your judgement: stovetop or pressure cooker is fine when it suits the dish better. Put the original method in one tip ("The original bakes it in the oven at 200 °C for 30 min").
- A step that has to be repeated per basket gets `"batch": <portions per basket>`. The app then shows "2 batches" and adds the time when he picks more portions.
- **His cupboard** (`kitchen.json` → `cupboard`): name those ingredients exactly as written there (`soy sauce`, `red miso paste`, `chicken stock cube`), so the grocery list knows he has them.
- **Swaps:** when the recipe needs something he doesn't have but his cupboard has something close, keep the original ingredient and add a `swap` that he answers yes/no in the app, with the amount adjusted. To drop a tiny optional ingredient, use `"swap": { "ask": "...", "omit": true }`. Never swap silently, and don't swap when it would really change the dish.
- Metric only (g, ml); convert cups. Add an estimated `weight` in grams to things he'd weigh or compare: a chicken thigh, an onion, a can. Not eggs. `weight` is the total for the whole `qty` (4 thighs → 500), not per piece.

## recipes/<slug>.json
```json
{
  "slug": "…", "title": "lowercase title", "tagline": "a short warm one-liner",
  "status": "try",
  "source": { "type": "instagram", "url": "https://www.instagram.com/reel/<id>/", "creator": "@handle" },
  "servings": 2, "servingsLabel": "portions", "minutes": 30, "fridgeDays": 3,
  "macros": { "kcal": 0, "protein": 0, "fiber": 0, "carbs": 0, "fat": 0 },
  "paper": "lined | grid | sketch | kraft", "accent": "#hex that suits the food",
  "art": "art/<slug>.svg", "tags": ["dinner", "…"],
  "ingredients": [ { "name": "section name", "items": [
    { "qty": 1, "unit": "g | ml | pc | tsp | tbsp | portion", "item": "chicken thigh", "weight": 120, "note": "boneless", "aisle": "produce | meat & fish | dairy & eggs | bakery | baking | spices | pantry | frozen | other" },
    { "qty": 25, "unit": "g", "item": "white miso paste", "aisle": "pantry",
      "swap": { "ask": "white miso 25 g → your red miso, 20 g (it's saltier)?", "qty": 20, "unit": "g", "item": "red miso paste" } },
    { "qty": 15, "unit": "ml", "item": "water", "shop": false },
    { "qty": null, "item": "spring onions", "note": "to taste", "aisle": "produce" }
  ] } ],
  "steps": [ { "text": "One clear step.", "timer": 10 }, { "text": "…", "timer": 16, "batch": 6 } ],
  "tips": ["short", "useful", "three at most"]
}
```
- `macros`: per portion, estimated from USDA values for the amounts in the recipe.
- `timer` (minutes) only on steps where he waits for something.
- Write the recipe in your own words. Never copy the caption, and always link the source.
- `source.type`: `instagram`, `tiktok`, `youtube`, `web`, `text` or `photo`. The last two have no link: use `"note"` instead of `url` and `creator`.
- When the source gives no amounts, estimate them and say so in a tip.
- Steps: short, one action each, and explain anything a learner wouldn't know in half a line.

## Drawing (`art/<slug>.svg`)
Read `art/miso-chicken-ramen.svg` and `art/cinnamon-rolls.svg` and draw in the same hand-drawn style: `viewBox="0 0 320 240"`, everything inside `<g filter="url(#sketch)">`. Use the classes `ink` (outlines that draw themselves in), `fill` (watercolor fills), `late` (details that appear last), `steam` (rising wisps) and `bob` (a gentle bob). Show the finished dish, warm colors, and keep it simple: no text.

## When you can't
If there's no real recipe (no ingredients or steps in the caption, speech or frames), write nothing and end with `FAILED no recipe in it`.
