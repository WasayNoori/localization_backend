// Builds the course outline workbook (.xlsx) in one language: one row per
// lesson, for entering sections and lessons into the platform by hand. Data
// comes from buildScaffoldingExport; anything not translated yet falls back to
// the English text in red italic; names longer than a website tile fits are
// filled amber. The course description sits in row 3, above the table. exceljs is loaded on first use so it stays
// out of the course page's main bundle.
import type { Cell, Worksheet } from 'exceljs';
import { SOURCE_LANGUAGE, findLanguage } from '../config/languages';
import { TILE_NAME_MAX_CHARS, isTooLongForTile } from '../config/limits';
import type { CourseStructure, CourseStructureLesson } from '../types/catalog';
import { buildScaffoldingExport, type ScaffoldingExportLesson } from './scaffolding-export';

const FONT = 'Arial';
const HEADER_FILL = 'FF1F3864';
const BAND_FILL = 'FFEEF3FA';
const SECTION_BORDER = 'FF8EA9DB';
const UNTRANSLATED = 'FFC00000';
const MUTED = 'FF595959';
const TOO_LONG_FILL = 'FFFFE699';
const FIRST_DATA_ROW = 5;

/** Text in the export language, or the English fallback when it isn't translated yet. */
interface OutlineText {
	text: string;
	untranslated: boolean;
}

interface OutlineRow {
	sectionIndex: number | null;
	sectionTitle: OutlineText;
	lessonNumber: number;
	lessonId: string;
	lessonName: OutlineText;
	description: OutlineText;
}

function text(value: string | null, english: string | null): OutlineText {
	if (value !== null) return { text: value, untranslated: false };
	return { text: english ?? '', untranslated: !!english };
}

function lessonText(l: ScaffoldingExportLesson, english: CourseStructureLesson) {
	return { lessonName: text(l.lessonName, english.lessonName), description: text(l.description, english.description) };
}

function localDate(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export async function buildOutlineWorkbook(course: CourseStructure, language: string, now = new Date()): Promise<Blob> {
	const { default: ExcelJS } = await import('exceljs');
	const data = buildScaffoldingExport(course, language, now);
	const lang = language === SOURCE_LANGUAGE.code ? SOURCE_LANGUAGE : findLanguage(language);
	const subtitle = `Course ID: ${course.id} · Language: ${lang?.name ?? language} (${language.toUpperCase()}) · Exported ${localDate(now)}`;

	// Same order as course.sections / unsectionedLessons, so the English fallback lines up by index.
	const sections = data.sections.map((s, i) => {
		const english = course.sections[i];
		return { sectionIndex: s.sectionIndex, title: text(s.title, english.title), lessons: s.lessons.map((l, j) => lessonText(l, english.lessons[j])) };
	});
	const rows: OutlineRow[][] = sections.map((s, i) =>
		s.lessons.map((l, j) => ({ sectionIndex: s.sectionIndex, sectionTitle: s.title, lessonNumber: j + 1, lessonId: course.sections[i].lessons[j].id, ...l }))
	);
	if (data.unsectionedLessons) {
		const noSection: OutlineText = { text: '(No section)', untranslated: false };
		rows.push(
			data.unsectionedLessons.map((l, j) => ({
				sectionIndex: null,
				sectionTitle: noSection,
				lessonNumber: j + 1,
				lessonId: l.id,
				...lessonText(l, course.unsectionedLessons[j])
			}))
		);
	}

	const workbook = new ExcelJS.Workbook();
	workbook.created = now;

	// Sheet 1: Outline
	const outline = workbook.addWorksheet('Outline', {
		views: [{ state: 'frozen', ySplit: FIRST_DATA_ROW - 1 }],
		pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' }
	});
	writeTitle(outline, course.courseName, subtitle);
	const courseDescription = text(data.courseDescription, course.description);
	let untranslatedCells = 0;
	if (courseDescription.text) {
		// Row 3, across the table's width; row height estimated from the text (Excel doesn't autofit merged cells).
		outline.mergeCells('A3:F3');
		const cell = outline.getCell('A3');
		cell.value = courseDescription.text;
		cell.font = { name: FONT, size: 10 };
		cell.alignment = { vertical: 'top', wrapText: true };
		outline.getRow(3).height = Math.max(15, Math.ceil(courseDescription.text.length / 190) * 13 + 4);
		if (courseDescription.untranslated) {
			markUntranslated(cell);
			untranslatedCells++;
		}
	}
	writeHeader(outline, ['Section #', 'Section Title', 'Lesson #', 'Lesson ID', 'Lesson Name', 'Lesson Description'], [10, 38, 10, 18, 40, 80]);
	outline.autoFilter = 'A4:F4';

	let rowNumber = FIRST_DATA_ROW;
	let tooLongNames = 0;
	rows.forEach((group, groupIndex) => {
		group.forEach((r, i) => {
			const row = outline.getRow(rowNumber++);
			row.values = [r.sectionIndex ?? '', r.sectionTitle.text, r.lessonNumber, r.lessonId, r.lessonName.text, r.description.text];
			row.eachCell({ includeEmpty: true }, (cell, col) => {
				cell.font = { name: FONT, size: 10 };
				cell.alignment = { vertical: 'top', wrapText: true, horizontal: col === 1 || col === 3 ? 'center' : undefined };
				if (groupIndex % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND_FILL } };
				if (i === 0) cell.border = { top: { style: 'thin', color: { argb: SECTION_BORDER } } };
			});
			const translatable: [number, OutlineText][] = [[2, r.sectionTitle], [5, r.lessonName], [6, r.description]];
			for (const [col, value] of translatable) {
				if (!value.untranslated) continue;
				markUntranslated(row.getCell(col));
				untranslatedCells++;
			}
			if (isTooLongForTile(r.lessonName.text)) {
				markTooLong(row.getCell(5));
				tooLongNames++;
			}
		});
	});
	const lastLessonRow = rowNumber - 1;
	let noteRow = lastLessonRow + 2;
	if (untranslatedCells > 0) {
		const note = outline.getCell(noteRow++, 1);
		note.value = `Red italic = not translated yet (${untranslatedCells} cell(s)); English shown instead.`;
		markUntranslated(note);
	}
	if (tooLongNames > 0) {
		const note = outline.getCell(noteRow, 1);
		note.value = `Amber = lesson name longer than ${TILE_NAME_MAX_CHARS} characters (${tooLongNames}); the website tile shrinks the font.`;
		note.font = { name: FONT, size: 10 };
		note.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOO_LONG_FILL } };
	}

	// Sheet 2: Sections
	const summary = workbook.addWorksheet('Sections', { views: [{ state: 'frozen', ySplit: FIRST_DATA_ROW - 1 }] });
	writeTitle(summary, course.courseName, subtitle);
	writeHeader(summary, ['Section #', 'Section Title', 'Lessons'], [10, 38, 10]);
	const range = `Outline!$A$${FIRST_DATA_ROW}:$A$${Math.max(lastLessonRow, FIRST_DATA_ROW)}`;
	sections.forEach((s, i) => {
		const n = FIRST_DATA_ROW + i;
		const row = summary.getRow(n);
		row.values = [s.sectionIndex, s.title.text, { formula: `COUNTIF(${range}, A${n})`, result: s.lessons.length }];
		row.eachCell({ includeEmpty: true }, (cell, col) => {
			cell.font = { name: FONT, size: 10 };
			cell.alignment = { vertical: 'top', wrapText: true, horizontal: col === 1 || col === 3 ? 'center' : undefined };
		});
		if (s.title.untranslated) markUntranslated(row.getCell(2));
		if (isTooLongForTile(s.title.text)) markTooLong(row.getCell(2));
	});
	const totalRow = summary.getRow(FIRST_DATA_ROW + sections.length);
	const lastSectionRow = FIRST_DATA_ROW + sections.length - 1;
	totalRow.getCell(2).value = 'Total lessons';
	totalRow.getCell(3).value = {
		formula: sections.length ? `SUM(C${FIRST_DATA_ROW}:C${lastSectionRow})` : '0',
		result: sections.reduce((n, s) => n + s.lessons.length, 0)
	};
	totalRow.eachCell((cell, col) => {
		cell.font = { name: FONT, size: 10, bold: true };
		cell.alignment = { horizontal: col === 3 ? 'center' : undefined };
		cell.border = { top: { style: 'thin', color: { argb: SECTION_BORDER } } };
	});

	const buffer = await workbook.xlsx.writeBuffer();
	return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** `<courseId> Outline <LANG>.xlsx` — the name it has in Box too. */
export const outlineFileName = (courseId: string, language: string) => `${courseId} Outline ${language.toUpperCase()}.xlsx`;

/** Saves the workbook as `<courseId> Outline <LANG>.xlsx` via a temporary download link. */
export async function downloadOutlineWorkbook(course: CourseStructure, language: string): Promise<void> {
	const blob = await buildOutlineWorkbook(course, language);
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = outlineFileName(course.id, language);
	link.click();
	URL.revokeObjectURL(url);
}

function writeTitle(sheet: Worksheet, title: string, subtitle: string) {
	const titleCell = sheet.getCell('A1');
	titleCell.value = title;
	titleCell.font = { name: FONT, size: 14, bold: true };
	const subtitleCell = sheet.getCell('A2');
	subtitleCell.value = subtitle;
	subtitleCell.font = { name: FONT, size: 10, color: { argb: MUTED } };
}

function writeHeader(sheet: Worksheet, labels: string[], widths: number[]) {
	widths.forEach((width, i) => (sheet.getColumn(i + 1).width = width));
	const header = sheet.getRow(FIRST_DATA_ROW - 1);
	header.values = labels;
	header.eachCell((cell) => {
		cell.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
		cell.alignment = { vertical: 'middle', wrapText: true };
	});
}

function markTooLong(cell: Cell) {
	cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOO_LONG_FILL } };
}

function markUntranslated(cell: Cell) {
	cell.font = { ...cell.font, name: FONT, size: 10, italic: true, color: { argb: UNTRANSLATED } };
}
