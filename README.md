# Cradle

Cradle is a tool to help create Wikibase (eg Wikidata) items that are based on a specific pattern (eg "ancient ceramicist").
These patterns can be defined on-wiki as wikitext or ShEx.
The user is then presented with a form that allows a hard-limited, soft-limited, or free addition of statements.

## Setup

### Config file

- Create a `config.js` JavaScript (_not_ JSON!) file in `public_html`. Make sure the config object remains valid JSON (keys in double quotes etc).
- Copy the code from `config.js.template`, and modify it according to your installation.
- Create an `oauth.ini` file with the OAuth data from your tool, on your wiki, in the tool root directory (_not_ `public_html`!):

```ini
[settings]
agent = YOUR_TOOL_NAME
consumerKey = FOO
consumerSecret = BAR
```

`public_html/config.js` and `oauth.ini` are git-ignored on purpose; `oauth.ini` contains the OAuth consumer secret and must never be committed.

### Composer

Install the required PHP via composer:

```sh
composer install
```

## Project layout

- `public_html/index.html` – page shell, CSS, library loading
- `public_html/vue.js` – bootstrap, routing, parsing of the wikitext form definitions
- `public_html/vue_components/main-page.html` – form list and ShEx entry
- `public_html/vue_components/subject-page.html` – form for a subject definition
- `public_html/vue_components/shex-page.html` – form generated from an EntitySchema
- `public_html/vue_components/form-mixin.js` – shared form state and item creation logic
- `public_html/vue_components/prop-value.html` – one editable statement value
- `public_html/vue_components/class-typeahead.html` – item search constrained to instances of one or more classes
- `public_html/vue_components/login-status.html` – prominent login state bar, visible on all screen sizes
- `public_html/api.php` – OAuth/Widar API endpoint

## Form definition syntax

Forms are defined on the configured source page. A level-2 heading starts a form;
`:` lines name the form, and `;` lines declare term defaults, options and properties:

```text
== video game ==
:en:video game
;P31:hardselect:Q7889|mandatory|instruction:Pick the video game class
;P19:class:Q515|instruction:Cities only
;descriptions:instruction:Short summary for search; keep it lowercase
;descriptions:en:video game|de:Videospiel
;labels:en:Default label
;aliases:en:Default alias
```

Options are separated with `|`. Supported property options:

- `hardselect:Q1,Q2` – restrict the value to this list (rendered as a dropdown)
- `softselect:Q1,Q2` – offer these values, but still allow a free search
- `class:Q1,Q2` – restrict item search to instances of these classes (CirrusSearch
  `haswbstatement:P31=...`; direct instances only)
- `mandatory` – require at least one value before saving
- `instruction:...` – one line of help text shown next to the field

`labels`, `aliases` and `descriptions` are pseudo-properties for the term fields.
They accept per-language defaults (`;descriptions:en:Short summary`) and an
`instruction` option. Defaults only fill empty fields; drafts, query parameters
and values loaded for editing take precedence. Instruction text cannot contain `|`.

## Prefilling from a URL

Values can be pre-filled with query parameters on a form URL:

```text
#/subject/video_game?label[en]=Foobar%20Game&description[en]=2022%20video%20game&P31=Q7889&P577=2022-12-01
```

- `label[en]`, `description[en]`, `alias[en]` (or `label_en` etc.) set term values.
- `Pxx=...` sets a statement. Item values are Q IDs, monolingual values use
  `language:text`, string-like datatypes take the raw text, and time/quantity and
  other datatypes are parsed with `wbparsevalue`.
- Separate multiple values with `|` (URL-encoded as `%7C`).
- Values for properties not present in the form, or outside a `hardselect`, are
  discarded.

## Editing existing items

- `#/item/Q12345` shows the form chooser and keeps the item ID on each form link.
- `#/subject/<form>/Q12345` and `#/shex/<schema>/Q12345` edit the item directly.

Saving uses `wbeditentity` with the item ID and `baserevid`. Existing statements are
updated rather than duplicated, statements/terms removed from the form are deleted,
and qualifiers, references, ranks and unrepresentable `novalue`/`somevalue` claims
are preserved. The entity is reloaded after saving so repeated saves stay consistent.

## References

Each claim has an *Add reference* control that requires a URL (P854) and adds a
retrieved date (P813) automatically. Existing references are listed and can be
removed; they are preserved when the value is edited.

## Login and drafts

The OAuth login state is shown in a bar above the navigation on every screen size.
While editing a form, the entered values are kept in `sessionStorage` (keyed by
route) so an OAuth round trip returns to the same form without losing work.
Successful item creation clears that draft, and `api.php?action=logout` returns
the user to the tool.
