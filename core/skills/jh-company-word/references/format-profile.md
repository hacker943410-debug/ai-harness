# Private company Word profile

Store one local directory containing:

| File | Purpose |
|---|---|
| `reference.docx` | Exact retained source; SHA-256 fixed in the profile |
| `profile.json` | Page/section geometry, package-part inventory, stable component/slot locators and quality gates |
| `artifact.md` | Measured typography/table/component rules, content capacities, intended adaptations and render evidence |
| `reference-render/` | Locally rendered reference pages; never public CI artifacts |

The project binding `.ai/company-word.json` contains only `schema_version: 1`,
`skill: "jh-company-word"`, and an absolute local `profile_path`. It does not
contain business prose, passwords or credentials. A user-wide binding may live
under the active Codex home. Project binding overrides the user-wide default.

Profile capture is deliberate: inspect all distinct page patterns and create a
selection JSON with top-level `word/document.xml` body indices. `prototypes`
contains `heading1`, optional `heading2`/`heading3`, `body`, optional `bullet`, and
`table`. `body_section` selects the source section properties. Optional `cover`,
`cover_section` and `cover_slots` select a cover and editable fields. A cover
slot role is one of title/subject/subtitle/version/owner/summary.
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
`owner`, `summary`, `running_title`, `include_cover`, and `sections`.
Each section has `heading`, optional `level` (1–3), `paragraphs`, `bullets`, and
`tables`; a table has `headers` and rectangular string `rows`.
Only supplied facts fill slots. Covers are not forced on short memoranda.

The ordinary report schema supports cover, body, headings, lists and tables.
For operating procedures, use the dedicated schema below. Custom report
dividers and other layouts outside these schemas require explicit composition.

All unmodified ZIP parts, including themes, styles, numbering and media, remain
byte-identical. Reports change main content, settings, core metadata and
header/footer text/fields. SOPs with supplied images also add embedded PNG
parts and the corresponding content type and internal relationships. The build receipt binds source,
content and output hashes. It is local evidence, not a cryptographic attestation
or a guarantee that an AI selected the skill.

For additional tables, retain the source's borders, fill and text properties;
adapt column widths within printable width and repeat the header. A content
capacity error requires editing the content/layout, never silently shrinking
text. Regenerate to a new output path for each iteration.

## 운영절차서 작성

1. [입력 JSON](operating-procedure.json)을 개인 작업 폴더에 복사하고 대괄호
   안내문을 업무 정보로 바꾼다. 빈 양식을 제공할 때에는 안내문을 유지한다.
   개정 이력과 승인은 사용자가 확인한 값만 기록한다. 회사 표지가 등록된 경우
   그 표지를 사용한다. 표지가 없는 프로필은 등록된 제목·본문 서식으로 생성한다.
2. 복수의 수행 단계와 예외는 해당 배열에 항목을 추가한다. 시작 조건
   `G01`의 `first_step`은 실제 단계 `T01`을 가리킨다. 각 단계의
   `exception_ids`는 예외 ID(`E01`) 배열이다. 예외의 `contact_id`는
   연락처(`C01`)를 가리킨다. ID는 문자와 숫자 2~4자리로 구성한다.
   시작 조건의 `actor`, `action`을 생략하면 첫 단계의 담당·조치를 표시한다.
   예외가 없으면 `exceptions`와 해당 단계의 `exception_ids`에 빈 배열을
   쓴다. `appendix`는 선택 항목이며 비어 있으면 문서에서 생략한다.
   내용은 `[{"title":"부록 제목","text":"내용"}]` 형식이다.
3. 역할별 흐름은 순서·담당 역할·수행 업무·다음 인계를 담은 Word 표로
   편집할 수 있다. 그림을 함께 싣는 경우 최상위 `flow_image` 또는 단계의
   `screenshot`에 `{"path":"images/flow.png","alt":"접수에서 검토까지의 인계 순서"}`
   형식으로 경로와 대체 텍스트를 지정한다. `screenshot_caption`은 확인 지점을
   설명한다. 그림은 JSON 파일의 폴더 또는 하위 폴더 안에 있는 PNG를 사용한다
   (파일당 8 MiB, 4천만 화소, 압축 해제한 화면 데이터 96 MiB 이내).
   회사의 편집 가능한 프로세스 도식 슬라이드가 있을 때는 사용자가 지정한
   로컬 원본 또는 개인 프로필이 가리키는 위치를 먼저 확인하고 복사본에서
   편집한다. 가로 인쇄 폭 안에 들어오도록 단계와 담당 역할을 축으로 나누고,
   도형에 본문의 작업 ID(`T01` 등)를 붙인다. 인계선과 분기 조건은 도식에
   남기고 SLA, 긴 예외 설명, 상세 조치는 본문의 해당 표로 옮긴다.
   완성한 슬라이드를 PNG로 내보내 `flow_image`에 연결한다. 편집용 원본과
   생성한 도식은 개인 보관 위치에 둔다. 원본이 없으면 역할별 Word 표를 쓴다.
4. `build`와 `verify`에 같은 프로필과 출력 경로를 준다. 목차 제목은 본문
   책갈피로 이동하고 오른쪽의 페이지 필드는 `PAGEREF`다. 첫 생성 시 페이지
   캐시는 `…`로 표시된다. Word에서 페이지를 계산한 뒤 각 `SOP_` 책갈피의
   표시 쪽 번호(`Range.Information(wdActiveEndAdjustedPageNumber)`)를 읽어
   JSON 개체에 저장한다. Windows Word에서는
   `Render-CompanyWord.ps1 -InputPath <첫파일.docx> -PdfPath <새파일.pdf> -SopPageMapPath <pages.json>`
   으로 이 작업을 수행할 수 있다. 키는 문서에 있는 모든 `SOP_` 책갈피 이름이고 값은
   1~9999의 정수이다. 기존 명령에 `--page-map <pages.json>`을 추가하고 새
   DOCX로 생성한 뒤 그 파일에 대해 `verify`를 실행한다. 실제 Word에서 모든
   목차 쪽 번호와 표·그림·페이지 나눔을 확인한다. 열 때 필드 갱신을 강제하지
   않는다. Word에서 직접 편집한 뒤에는 필요한 필드를 수동 갱신한다. 직접
   저장한 사본은 바이트가 달라져 최초 생성 영수증의 해시 검증 대상에서 벗어난다.
