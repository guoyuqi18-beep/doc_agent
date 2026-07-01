---
name: sses-g10-english-lesson-plan
description: Generate or rewrite lesson plans in the style of SSES Grade 10 English / IGCSE & A Level lesson plan documents. Use when the user mentions "SSES 10E", "Yuki", "尚德 10E", "IGCSE & A Level", or asks for Listening / Reading / Writing / Speaking / Cambridge C20 lesson plans. The skill preserves the real SSES two-table-plus-supplementary layout with five fixed tables and the canonical `Plan | Plan | Plan` body, and keeps the lesson body in English.
---

# sses-g10-english-lesson-plan

Generate or rewrite lesson plans in the real SSES Integrated Department IGCSE & A Level Programme style used by Shangde Experimental School (SSES) Grade 10 ESL.

The skill does **not** invent school policy, exam-board statements, textbook editions, or specific dates. It works from the real reference templates stored in `templates/` and the index in `inputs/shangde_g10_lesson_plans/index.md`.

---

## When to use

Invoke this skill when **any** of the following match:

- User says "按尚德 10E 教案格式", "SSES 10E 教案", "尚德高中英语教案", or "Yuki / 10E / IGCSE & A Level 课程教案".
- User says "SSES lesson plan" or "A Level ESL lesson plan".
- User asks for a **Listening / Reading / Writing / Speaking** lesson plan for SSES Grade 10.
- User asks for a **Cambridge C20** lesson / whole-paper practice plan (S1 / S2 / S3 / S4).
- User provides a high-school English topic and asks for a formal SSES-format plan.

Do **not** invoke for: generic teacher-document tasks that are not SSES G10 ESL, or for non-lesson deliverables (rubrics, parent letters, etc.). Use the project-level `CLAUDE.md` policy for those.

---

## Workflow

1. **Identify the lesson type.** Pick one:
   - General skill-agnostic plan
   - Listening
   - Reading
   - Writing (Blog / Picture Description / Letter / Email / Argumentative Article)
   - Speaking
   - Cambridge C20 paper practice (Listening / Reading / Writing, S1–S4)
2. **Open the matching templates.**
   - `templates/sses-g10-general-lesson-template.docx` (+ `.md`)
   - `templates/sses-g10-listening-lesson-template.docx` (+ `.md`)
   - `templates/sses-g10-reading-lesson-template.docx` (+ `.md`)
   - `templates/sses-g10-writing-lesson-template.docx` (+ `.md`)
   - `templates/sses-g10-cambridge-c20-paper-template.docx` (+ `.md`)
3. **Read the matching Markdown template** to learn the fixed fields, replaceable fields, table structure, and wording bank.
4. **Collect missing data from the user** if any required field is absent:
   - Date / week code (e.g. `G10 S2 W7`)
   - Exam reference (e.g. `AQA ESL 2025 Jun: Reading (1)`)
   - Lesson topic / specific text / vocabulary list
   - Teacher name and class (default to `Yuki` / `10E` only if the user confirms or the source template uses them).
5. **Draft the plan** following the SSES 5-table structure:
   - Table 1: Header / metadata (9 rows × 2 cols)
   - Table 2: Plan body (5 rows × 3 cols, with `Plan | Plan | Plan` merged header)
   - Table 3: Additional information (Differentiation / Assessment / Health & Safety)
   - Table 4: Reflection prompts (repeat the same block twice)
   - Table 5: Summary evaluation (2 things went well / 2 things to improve / 1 learning)
6. **Choose the output format.**
   - **Draft**: render a Markdown preview in chat that matches the SSES sections. Do **not** generate a `.docx`.
   - **Final**: generate a `.docx` using `document-skills:docx` with the project-local `docx` Node module, and save to `outputs/`.
7. **Use placeholders** for any field the user did not provide (e.g. `[Date: G10 S2 W?]`).
8. **Stop and ask** before inventing exam-paper names, textbook editions, school policies, or student data.

---

## SSES template structure (recap)

### Table 1 — Header (9 rows × 2 cols)

| # | Field | Default |
|---|-------|---------|
| 0 | Title (merged) | `SSES Integrated Department IGCSE & A Level Programme Lesson Plan` |
| 1 | Lesson | `ESL` |
| 2 | Date | placeholder |
| 3 | Teacher name | `Yuki` (only if user confirms) |
| 4 | Class | `10E` (only if user confirms) |
| 5 | Learning objectives to which this lesson is contributing | user-supplied or placeholder |
| 6 | Lesson objectives | 3 numbered `To ...` objectives |
| 7 | Vocabulary, terminology and phrases | numbered 1., 2., 3. ... |
| 8 | Previous learning | usually `N/A` |

### Table 2 — Plan body (5 rows × 3 cols)

Header row: `Plan | Plan | Plan` (merged).
Sub-header: `Planned timings | Planned activities | Resources`.
Rows: `Beginning`, `Middle`, `End`.
Resources column: `Slides/Handout` (almost always).

### Table 3 — Additional information (3 rows × 3 cols)

Header row: `Additional information` (merged).
Sub-header: `Differentiation | Assessment | Health and safety`.
Body row: `Support: ... Challenge: ... | <method> | None involved (typical)`.

### Table 4 — Reflection (3 rows × 2 cols)

Header row: `Reflection and evaluation` (merged).
Body: the same 6 reflection prompts repeated twice.

### Table 5 — Summary evaluation (2 rows × 1 col)

Header: `Summary evaluation`.
Body: `What two things went really well?` / `What two things would have improved the lesson?` / `What have I learned from this lesson?`

---

## Skill-specific 3-key strategies (use as the End-step recap)

- **Listening**: Predict → Listen for synonyms → Watch for distractors.
- **Reading**: Skim → Scan → Find synonyms.
- **Writing**: Review structure → Use vocabulary → Self-edit.
- **C20 paper**: PREDICT → LISTEN for synonyms → CHECK spelling & grammar.

---

## Output format

- **Draft (Markdown preview)**: render the plan in chat using a layout that mirrors the SSES tables in Markdown form. The user can copy it into the Word template by hand.
- **Final DOCX**: load the matching `.docx` template under `templates/`, replace placeholders, and save the result as `outputs/<date>_SSES_G10_<topic>_<LessonType>_Plan.docx`. Use the project-local `docx` package — do not install global dependencies.
- **Always** include editable placeholders like `[Date]` or `[Topic]` where the user did not provide a value.

---

## Safety

- Do **not** modify the source files in `inputs/shangde_g10_lesson_plans/` (those are real teacher files).
- Do **not** overwrite the templates in `templates/`. If a template needs to be re-derived, ask first.
- Do **not** claim a generated plan is an official SSES document. The output is a **draft** based on the real reference templates.
- Do **not** invent exam-board source, textbook edition, school policy, or specific lesson date.
- Do **not** use global `npm` or `pip`. Use the project-local `node_modules` and `.venv\Scripts\python.exe`.

---

## Reference

- Project policy: `CLAUDE.md` and `.claude/CLAUDE.md` (SSES section).
- Source file index: `inputs/shangde_g10_lesson_plans/index.md`.
- DOCX reference templates: `templates/sses-g10-*.docx`.
- Markdown reference templates: `templates/sses-g10-*.md`.
- Example prompts: `examples/teacher-prompts.md` (SSES section).
