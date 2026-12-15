# Task: Course outline Excel export

Status: built 2026-10-08 (`src/lib/localization/outline-excel-export.ts`). Agreed layout: sample `25SWSimPro Outline FR.xlsx`.

## Goal
On the course page, an **Export Excel** button next to the existing **Export JSON** button. It downloads the course outline in the language selected in the "Show in" switcher (`?lang=`, default EN). The team uses the file to enter sections and lessons into the platform by hand. Keep Export JSON as it is.

## Scope
- **Frontend only.** No backend change: the course page already loads everything (`CourseStructure`, with translations for every language).
- **Reuse `buildScaffoldingExport(course, language)`** (`src/lib/localization/scaffolding-export.ts`) for the data. Don't duplicate the translation-picking logic.
- **New module** `src/lib/localization/outline-excel-export.ts`, holding:
  - `buildOutlineWorkbook(course, language): Promise<Blob>`
  - `downloadOutlineWorkbook(course, language)`
- **Library:** `exceljs` (`pnpm add exceljs`). Load it with a dynamic `import('exceljs')` inside the build function, so it isn't in the page's main bundle.
- **File name:** `<courseId> Outline <LANG>.xlsx` (e.g. `25SWSimPro Outline FR.xlsx`).

## Workbook
Font Arial throughout: 10 pt for the body, 14 pt bold for the title.

### Sheet 1: "Outline" (one row per lesson)
- **Row 1:** the course name **in English** (`course.courseName`), bold 14 pt. It's English even when exporting another language; the user translates the title if needed.
- **Row 2:** `Course ID: <id> · Language: <Name> (<LANG>) · Exported <yyyy-mm-dd>`, grey 10 pt.
- **Row 3:** empty.
- **Row 4, header:** Section # | Section Title | Lesson # | Lesson ID | Lesson Name | Lesson Description
  - white bold text on dark blue (#1F3864)
  - column widths 10, 38, 10, 18, 40, 80
- **Row 5 onwards:** sections in order, then their lessons in order.
  - **Section #** is `sectionIndex`.
  - **Lesson #** is the lesson's position within its section, starting at 1.
  - **Section Title** is repeated on every row of the section, so filtering or sorting keeps it.
  - **Lesson ID** is unchanged.
  - **Section Title, Lesson Name and Lesson Description** are in the export language.
- **Untranslated items** (null in `buildScaffoldingExport`): write the English text in **red italic** (#C00000). Under the table, add a note: `Red italic = not translated yet (N cell(s)); English shown instead.` No note when nothing is missing, or when exporting English.
- **Lessons not placed in a section** (`unsectionedLessons`): append them after the last section with Section # empty and Section Title "(No section)".
- **Readability:**
  - alternate the row fill per section (white / #EEF3FA)
  - thin top border (#8EA9DB) on the first row of each section
  - wrap text, align to the top
  - centre Section # and Lesson #
- **Usability:**
  - freeze panes below the header (row 5)
  - autofilter on the header row
  - print setup: landscape, fit to one page wide, repeat the header row on each page

### Sheet 2: "Sections"
- Rows 1–2: the same title and language lines.
- Row 4, header: Section # | Section Title | Lessons (same header style).
- One row per section:
  - Section Title in the export language (red italic if untranslated)
  - **Lessons** as a formula: `=COUNTIF(Outline!$A$5:$A$<last>, A<row>)`
- A final row: "Total lessons" with `=SUM(...)` of the column.
- Freeze panes below the header.

## UI
- On `src/routes/courses/[courseId]/+page.svelte`, put the button next to `Export JSON (<LANG>)`. Label: `Export Excel (<LANG>)`, same `btn btn-sm` style.
- While the workbook builds (exceljs loads on first use), show "Exporting…" and disable the button.
- Show an error in the page's existing notice area if the build fails.

## Done when
- [x] `pnpm check` (svelte-check) is clean.
- [ ] Opening the file in Excel for SW Sim Pro FR matches the sample:
  - 17 sections and 42 lessons
  - Sections sheet total = 42
  - French titles, names and descriptions
  - English course title
- [x] An EN export has English everywhere and no note.
- [x] A language with missing translations shows red italic English plus the note with the right count.
- [ ] Export JSON still works unchanged.
- [x] Committed on its own, as one feature per commit.
