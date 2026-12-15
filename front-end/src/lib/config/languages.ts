// Target languages the console offers. One place — add a language here and
// every page, tab and dialog picks it up. Codes are what the backend expects
// (lowercase); `label` is what the UI shows.
export interface TargetLanguage {
	code: string;
	label: string;
	name: string;
}

export const TARGET_LANGUAGES: readonly TargetLanguage[] = [
	{ code: 'fr', label: 'FR', name: 'French' },
	{ code: 'de', label: 'DE', name: 'German' },
	{ code: 'es', label: 'ES', name: 'Spanish' },
	{ code: 'it', label: 'IT', name: 'Italian' }
];

export const DEFAULT_LANGUAGE = TARGET_LANGUAGES[0].code;

export function findLanguage(code: string | null): TargetLanguage | undefined {
	return TARGET_LANGUAGES.find((l) => l.code === code);
}

/** English — the source language. It has audio too, so voice Settings lists it with the targets. */
export const SOURCE_LANGUAGE: TargetLanguage = { code: 'en', label: 'EN', name: 'English' };

/** Every language with audio: English first, then the targets (lesson tabs, request dialog). */
export const AUDIO_LANGUAGES: readonly TargetLanguage[] = [SOURCE_LANGUAGE, ...TARGET_LANGUAGES];

/** Like findLanguage, but English counts too. */
export function findAudioLanguage(code: string | null): TargetLanguage | undefined {
	return AUDIO_LANGUAGES.find((l) => l.code === code);
}

/** A typical narration line per language, for voice previews in Settings. */
export const VOICE_SAMPLE_TEXT: Readonly<Record<string, string>> = {
	en: 'SOLIDWORKS Simulation is an analysis tool based on a numerical technique called Finite Element Analysis. In this lesson, I will apply a fixture and a force to the bracket.',
	fr: "SOLIDWORKS Simulation est un outil d'analyse basé sur une technique numérique appelée analyse par éléments finis. Dans cette leçon, je vais appliquer un déplacement imposé et une force au support.",
	de: 'SOLIDWORKS Simulation ist ein Analysewerkzeug, das auf einem numerischen Verfahren namens Finite-Elemente-Analyse basiert. In dieser Lektion bringe ich eine Einspannung und eine Kraft auf die Halterung auf.',
	es: 'SOLIDWORKS Simulation es una herramienta de análisis basada en una técnica numérica denominada análisis de elementos finitos. En esta lección, aplicaré una sujeción y una fuerza al soporte.',
	it: "SOLIDWORKS Simulation è uno strumento di analisi basato su una tecnica numerica chiamata analisi agli elementi finiti. In questa lezione applicherò un vincolo e una forza alla staffa."
};
