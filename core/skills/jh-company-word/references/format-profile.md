# Private company Word profile

Store one local directory containing:

| File | Purpose |
|---|---|
| `reference.docx` | Reviewed source or sanitized format-only reference with a fixed SHA-256 |
| `profile.json` | Page/section geometry, package-part inventory, stable component/slot locators and quality gates |
| `artifact.md` | Measured typography/table/component rules, content capacities, intended adaptations and render evidence |
| `reference-render/` | Locally rendered reference pages; never public CI artifacts |

The project binding `.ai/company-word.json` contains only `schema_version: 1`,
`skill: "jh-company-word"`, and an absolute local `profile_path`. It does not
contain business prose, passwords or credentials. A user-wide binding may live
under the active Codex home. Project binding overrides the user-wide default.
The same filename under `~/.agents` is the final user-wide fallback. Run
`company_word.py profile-status --project <project>` to check reference bytes,
component locations, and recorded measurements. A newly captured profile also
records a selection digest. Owner approval and visual quality require separate
review. `build` and `verify` use the same resolution.
An explicit `--profile` takes precedence. Keep this registration out of Git.

Profile capture is deliberate: inspect all distinct page patterns and create a
selection JSON with top-level `word/document.xml` body indices. `prototypes`
contains `heading1`, optional `heading2`/`heading3`, `body`, optional `bullet`, and
`table`. `body_section` selects the source section properties. Optional `cover`,
`cover_section` and `cover_slots` select a cover and editable fields. A cover
slot role is one of title/subject/subtitle/version/owner/summary.
`cover_tokens: true` selects an editable run template. In a private format-only
reference, place `{{cover:title:0}}` in an existing text run. For a value split
across styled runs, use offsets and an exclusive end, for example
`{{cover:title:0:5}}` and `{{cover:title:5}}`. Preserve any reviewed fixed
furniture in `cover_fixed_text`. Supported tokens are title, subject, subtitle,
version, owner, summary, running_title and date. Only use a date token when the
source design has a date. The same tokens work in header/footer text, including
textbox markup and its compatibility fallback. The title also supplies the
running title when that value is omitted.

An optional `cover_fit` rule can reclaim blank cover paragraphs when a value
wraps. Each rule includes `field`, `width_pt`, `font_pt`, `normal_lines`,
`spacers_per_line` and `spacers` (reviewed top-level paragraph indices).
Measure the rule in the target Word renderer. The tool preserves type size and
fails before writing if the rule runs out of blank space.

Use a separately sanitized format-only reference for this mode. Keep the
selected cover, necessary drawings and resources, and reviewed body prototypes.
Remove unrelated content, metadata, unused parts and relationships before
capture. Keep the DOCX and tool profile with the private template registration.
`running_text` maps exact source leaf-paragraph text to a replacement containing
`{{running_title}}`; images, logos and other drawing structures stay intact.
`preserve_text` lists reviewed fixed brand/copyright paragraphs. Unknown header
or footer prose is rejected. `clear_text_parts` explicitly names unused
header/footer parts whose source text must be erased in derivatives, such as
business-specific divider text. Do not clear parts needed by selected sections.
Tracked revisions, comments, real notes, custom properties or custom XML containing hidden prose
require a reviewed sanitized working copy; keep the original retained separately.

```text
python <skill>/scripts/company_word.py capture --source <reference.docx> --selection <selection.json> --profile <new-private-directory>
```

Capture refuses active content, tracked revisions, unreviewed external relationships, unsafe ZIP
paths, malformed XML and existing profiles. Never put the private directory
inside a public source checkout. These checks do not replace reviewing the
source document for confidential or unwanted content.

Build content JSON contains `title`, optional `subject`, `subtitle`, `version`,
`owner`, `summary`, `running_title`, `date`, `include_cover`, and `sections`.
Each section has `heading`, optional `level` (1–3), `paragraphs`, `bullets`, and
`tables` or `flowcharts`. A table has `headers` and rectangular string `rows`.
Only supplied facts fill slots. Covers are not forced on short memoranda.

A `flowcharts` entry uses ordered `nodes` and directed `edges`. Each node has a
unique `id`, a `label`, optional `roles` or legacy `owner`, and a `kind` of `start`, `step`
(default), `decision` or `end`. Each edge has `from`, `to`, an optional `label`,
and a `kind` of `normal` (default), `exception` or `return`. Supply explicit
decision and return labels. Word draws the nodes, labels and lines as editable
objects. Keep steps in sequence in `nodes`. Numbered activity cards read down
each time column and continue in the next column to its right. Decision and
return edges connect activities in the same role grid. Use an edge label such as
`검토 인계` to show an explicit handoff.

`roles` accepts plain names and objects with a `name` and optional
`responsibility`. For example `["요청자", "운영 담당"]` lists joint performers
without assigning a lead. Use `[{"name":"검토 담당","responsibility":"주관"}, {"name":"현장 지원","responsibility":"협업"}]`
when those responsibilities are part of the input. List a role again on every
step it performs. An activity with more than one role uses the explicit lead's
row or the first listed role's row if no lead is given. Other roles appear in
the activity card. An optional `role_order` lists actual role names in the desired
row order. Additional roles follow in order of first appearance. The role cell
for steps without an assigned role stays blank. When present, `roles`
overrides `owner`, including an explicit empty array. Existing `owner` strings
continue to work for steps without `roles`.

Supply the entire procedure in one chart, up to 240 nodes and 480 edges. The
tool groups as many activities as the printable area permits while preserving
the built-in type size. Each new section repeats its role headers. Matching
connection IDs and step numbers identify links between sections and display the
destination's diagram page. If an internal link would obscure another line or
label, the connection appears in the numbered references for that section.
Verification checks activity identities, untransformed visible connector
paths and stroke styles, printed diagram page and segment titles, and
matching outgoing and incoming page references against the planned layout.
It also compares each generated diagram paragraph, including its runs and
all drawing objects, with the plan recorded before the DOCX is assembled.
The check accepts the generator's structural form. Word edits and other
DrawingML representations can change that form even when their appearance
matches. Use the original generated document for receipt verification, and
review the rendered pages of an edited copy in Word. Regenerate older
flowcharts whose receipts lack the current layout contract.

The helper supports cover/body/heading/list/table composition. History,
approvals, TOC and dividers are inspected reference components; their presence
in the source inventory does not mean the helper automates their composition.
Use an explicit OOXML composition and broader verification when required.

All unmodified ZIP parts, including themes, styles, numbering and media, remain
byte-identical. Intentional changes are limited to main content, settings,
core metadata and header/footer text/fields. The build receipt binds source,
content and output hashes. It is local evidence, not a cryptographic attestation
or a guarantee that an AI selected the skill.

When a single reference section supplies both cover and body and the footer
counts section pages, the body restarts at page 1. The cover retains its
original numbering settings.

For additional tables, retain the source's borders, fill and text properties;
adapt column widths within printable width and repeat the header. A content
capacity error requires editing the content/layout, never silently shrinking
text. Regenerate to a new output path for each iteration.
