---
name: jh-company-word
description: Create company Word documents, reports and operating procedures from the user's private profile for 회사용 Word 양식, 회사 문서 양식, 회사 운영절차서 양식, SOP, or corporate Word formatting.
---

Use the company's retained Word reference as the design authority. The reference
is private local data and is not bundled with this public skill.

1. Resolve `.ai/company-word.json` in the current project, then the same filename
   under the active `CODEX_HOME` (or `~/.codex` when unset), then the shared user
   default `~/.agents/company-word.json`. Read `profile_path`;
   verify its reference hash with the helper. An explicit supplied profile takes
   precedence. If no profile exists, request one reference DOCX and distill it;
   do not silently substitute a generic corporate style.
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
4. For a report or memo, prepare the content JSON described in the profile
   reference. For an SOP, copy [the editable Korean starter](references/operating-procedure.json)
   into the user's private working directory. Preserve `document_type` and
   replace the bracketed prompts with supplied facts. Procedures use a cover,
   revision and approval records, a linked contents page, roles, triggers,
   access, tasks, exceptions, handoffs and contacts. Add appendix entries
   only when needed. Use these same local commands for either type:

   ```text
   python <skill>/scripts/company_word.py build --profile <private-directory> --content <content.json> --output <new.docx>
   python <skill>/scripts/company_word.py verify --profile <private-directory> --output <new.docx>
   ```

   The helper uses the retained profile's cover, headings, table cells and
   running titles. It writes a new DOCX and adjacent build receipt. The SOP's
   linked table of contents supports measured page caches and manual refresh.
   To include an actual flow diagram or task screenshot, supply a local PNG and
   alternate text. Editable Word tables are available when preparing a blank
   template. See the SOP fields and pagination workflow in the profile reference.
5. Open the generated file in Word, refresh fields and inspect every rendered
   page. `Render-CompanyWord.ps1` opens the document read-only and exports PDF;
   rasterize that PDF using an available trusted local renderer. It does not
   save Word's updated field caches into the DOCX. For SOP delivery, measure
   the target page of each SOP bookmark in Word with the renderer's optional
   `-SopPageMapPath <new-pages.json>`. Rebuild to a fresh filename
   with `--page-map` and verify that file. Open it and confirm the cached
   entries still match the bookmark pages. Record actual renderer,
   page count, font substitutions, and any intentional deviations.
6. Evaluate [quality.md](references/quality.md). `STRUCTURAL_PASS_VISUAL_REQUIRED`
   means only structural checks passed. Never claim Word compatibility, visual
   fidelity, activated client discovery or production readiness from file
   creation, skill installation, or a numerical score alone.

The reference, profile, source page images and generated business documents stay
local unless the user explicitly chooses a destination. Publish only generic
code, instructions and synthetic fixtures. Preserve original source bytes.
