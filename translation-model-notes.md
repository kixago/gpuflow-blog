# Price index: translation model

Status: open. Revisit before the February run, or sooner if a post reads badly.

## Problem

The monthly price index is translated by `translategemma:12b` on ollamacpp
(CPU, 16 threads, about 10 minutes per language, about 2.5 hours for 12
languages). Numbers, prices, names and currency formats come out right because
they are placeholders and the gates check them. The prose is uneven:

- German, Dec 18 dry run: "Ein RTX 4090 reichert seinem Besitzer weiterhin bis
  zu etwa 0,68 € pro kWh" (wrong verb; "Eine RTX 5090" and "Ein RTX 4090" in the
  same excerpt), "auf 17. Dezember 2026" (should be "am"), "Wechselkurs
  18. Dezember 2026" (missing "vom").
- The model adds currency names next to prices ("0,35 € Euro"). Stripped in
  code since fix8, but it shows the model misreads placeholders.
- Traditional Chinese comes back with simplified characters. Converted with
  OpenCC since fix7.
- Sentences that put two values side by side get them swapped or attached to
  the wrong words. Avoid that in english.mjs: one value per clause.

None of this is caught by the gates: they check structure, not meaning.

## Options

1. A larger TranslateGemma variant, if one is available in Ollama. Same
   prompt format, so a one-line change (`PRICE_INDEX_MODEL`). Cost: run time
   on CPU, possibly well over 2.5 hours.
2. Another open model on Ollama that is strong at German, Japanese and
   Chinese. Needs its own prompt and a check that it keeps {n}, <aN> and **.
3. A paid translation API for the languages it covers, the local model for
   the rest. Needs a sops secret and a per-month cost check.
4. Keep the model, review German (and any other language that reads badly)
   by hand before publishing: correct the sentence in
   `data/price-index/tm/<locale>.json` and it sticks for later months, since
   the memory is keyed by the English template, not the numbers.

Option 4 works today and pairs with any of the others: a corrected sentence
in the memory is never sent to the model again.

## How to compare

- Run each candidate as a dry run with `--data data/price-index/2026-12.json`
  and `--fx` pointing at a saved rate file, so every model sees the same
  input, with `PRICE_INDEX_LOCALES=de,ja,zh_cn` first.
- Compare against the published December posts, which read well.
- Record run time per language and whether every language passes the gates.
