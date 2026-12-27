---
name: jh-company-word
description: Create company Word documents from the user's private reference profile when asked for 회사용 Word 양식, 회사 문서 양식, or corporate Word formatting. Preserve the reference's visual system while adapting the outline to the requested document.
---

Use the company's retained Word reference as the design authority. The reference
is private local data and is not bundled with this public skill.

1. Use the installed skill directory returned by `JHarness.cmd skills read jh-company-word`.
   Run `python <skill>/scripts/company_word.py profile-status --project <project>`
   to resolve and verify the private profile. Precedence is an explicit
   `--profile`, project `.ai/company-word.json`, the active `CODEX_HOME`
   (or `~/.codex` when unset), then `~/.agents/company-word.json`.
   If no binding is registered, use `JHarness.cmd templates list` and
   `templates show <id>` to check for an existing private company Word template.
   Follow its verified local instructions to supply its generator profile
   using `--profile`. If none exists, ask for a private profile or an approved
   reference DOCX for local capture before generating the requested format.
   If an existing binding is invalid, ask its owner to verify or correct it.
2. Read the private `artifact.md`, `profile.json`, and the relevant source page
   images. Confirm page geometry, theme/fonts, cover, heading levels, body,
   tables, logos, running titles, footer and numbering. See
   [format-profile.md](references/format-profile.md).
3. Map the user's actual content to the requested document type. Reuse source
   components; a long SOW reference does not require every later report to
   use the same chapters. Use a cover for formal reports; omit it for a short
   memo when appropriate. Include history/approval/TOC/dividers only when the
   document needs them. Never copy sample people, dates, approvals or business
   claims into a new document. Do not invent missing facts.
4. For cover, body, headings, lists, tables, and procedure flowcharts, write a
   content JSON and run:

   ```text
   python <skill>/scripts/company_word.py build --project <project> --content <content.json> --output <new.docx>
   python <skill>/scripts/company_word.py verify --project <project> --output <new.docx>
   ```

   The helper clones the retained package and documented prototypes, preserves
   untouched ZIP parts, replaces source running titles, and requests field
   refresh. It refuses overwrites. Supply actual steps, roles and directed links
   in a section's `flowcharts`. The default is an editable monochrome Word
   drawing. The drawing, its labels, and the paragraph breaks inside each card
   stay visible when the reference defaults new text to hidden. Reference
   styles and the hiding of other retained content stay intact. Steps sit in
   horizontal role rows and follow a numbered sequence.
   Keep the entire procedure in one chart input. The tool packs steps into
   consecutive sections and repeats role headers and connection references
   across pages. See the profile reference for supported input and print limits.
   Add `--profile <private-directory>` to both commands when using an explicitly
   selected profile.
   Rich history/approval/TOC/divider composition
   uses direct source-derived OOXML with a documented expanded slot map and its
   own fidelity checks; do not represent the helper as supporting those modes.
5. Open the generated file in Word, refresh fields and inspect every rendered
   page. `Render-CompanyWord.ps1` opens the document read-only and exports PDF;
   rasterize that PDF using an available trusted local renderer. It does not
   save Word's updated field caches into the DOCX. If cached fields must be
   persisted, use a separate working copy, save it in Word, then repeat package,
   layout and content verification on that final copy. Record actual renderer,
   page count, font substitutions, and any intentional deviations.
6. Evaluate [quality.md](references/quality.md). `STRUCTURAL_PASS_VISUAL_REQUIRED`
   reports that the output matches the generator's structural contract.
   Keep the original DOCX for this check. Review the actual pages of any
   manually edited copy in Word before use. Visual fidelity and production
   readiness require their own evidence.

The reference, profile, source page images and generated business documents stay
local unless the user explicitly chooses a destination. Publish only generic
code, instructions and synthetic fixtures. Preserve original source bytes.
