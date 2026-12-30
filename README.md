# Norfolk Korfball website

The build uses the root-level `template.html` for the page structure and styling. Website card data lives in Markdown under `content/`, and website assets are in the root-level `assets/` folder. The `original/` folder is left unchanged. Run the builder from the project root:

```sh
npm ci
node build.mjs
```

The generated site is written to `dist/index.html`, with assets copied from `assets/` to `dist/assets/`.
The build minifies inline JavaScript in the generated HTML; `template.html` remains readable.

To serve the generated site locally, run:

```sh
node serve.mjs
```

Then open `http://127.0.0.1:8080`. The server runs `build.mjs` before serving, then watches the builder, template, content, and assets for changes and rebuilds automatically. Refresh the browser to see updates. To use another port, set `PORT` (for example, `PORT=3000 node serve.mjs`).

## GitHub Pages

The GitHub Actions workflow builds the site with Node.js 22 and deploys `dist/` on pushes to `master`. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

## Fixtures card

Edit `content/fixtures/intro.md` to change the section badge, provider label, heading, and description. Each additional Markdown file in `content/fixtures/` creates a league card:

```markdown
---
eyebrow: Top Flight Division
nav_label: League 1
url: https://example.com/fixtures
button: League Portal
accent: dark
---
# Norfolk League 1
Fixtures, results, and the league table.
```

`accent` can be `dark` or `gold` and controls the fixture card and button colors, including the desktop and mobile header buttons. The URL must use `http` or `https`. The two fixture files with `nav_label` set also provide the league buttons in the desktop and mobile header, as well as the hero buttons.

The homepage's “Next NKA match weekend” panel reads the public fixture spreadsheet when the page loads and shows upcoming NKA 1 and NKA 2 games for the next scheduled weekend.

## Document cards

Add one Markdown file per document in `content/documents/`:

```markdown
---
id: policy
category: governance
sort_order: 1
updated: October 2026
file: assets/documents/policy.pdf
hidden_from_main_grid: false
---
# Policy title
Short description shown on the card.
## Summary
- First preview point
- Second preview point
```

The displayed file type is derived from the `file` extension, and the size is read from the matching local file; a missing file is reported as `0 KB`. `category` must be a lowercase slug using letters, digits, or hyphens. Optional `sort_order` must be a positive integer; cards with an order appear first in ascending order, followed by unordered cards in filename order. The filter pills are generated from the categories of documents shown in the main grid; hidden documents do not add empty filters. Existing categories retain friendly labels, while new categories are title-cased automatically. Omit `updated` when no date should be shown. Set `hidden_from_main_grid: true` for documents used in the refereeing resources but not in the main document grid.

Edit `content/documents/intro.md` to control the documents section badge, heading, and description. The intro file is not treated as a document card.

## Refereeing cards

Add one Markdown file per card in `content/refereeing/`:

```markdown
---
style: checklist
icon: whistle
accent: dark
---
# Card title
Card description.
## Points
- A checklist item
```

`style` can be `checklist`, `pathway`, or `resources`; `accent` can be `dark` or `gold`. Use an optional `## Links` section for external links (`- [Label](https://example.com) | icon=arrow-up-right`) and `## Documents` for links to document previews (`- [Label](doc:policy) | icon=file-text`).

Edit `content/refereeing/intro.md` to control the refereeing section badge, heading, and description. The intro file is not treated as a card.

## Club cards

Edit `content/clubs/intro.md` to control the clubs section badge, heading, and description. Each other Markdown file in `content/clubs/` creates a club card:

```markdown
---
logo: https://example.com/club-logo.png
venue: Local sports centre
---
# Club name
## Training
- Wednesday evenings
```

Optionally add a website or social page link:

```markdown
## Website
- [Visit the club website](https://example.com)
```

Club logos may use HTTPS URLs or files stored inside `assets/`; the build copies local assets into `dist/assets/`. Website links may use HTTP or HTTPS.
