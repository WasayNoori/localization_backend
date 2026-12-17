// src/services/parsing/planCourseSplit.ts
import type { SegmentGranularity } from "../../db/schema.js";
import type { LessonReadiness, LessonReadinessStatus, ResplitLoss } from "../../interfaces/ILessonReadinessService.js";

export interface CourseSplitOptions {
  /** How lessons split by this run are cut. Omitted: new splits are "segment", re-splits keep the lesson's current granularity. */
  granularity?: SegmentGranularity;
  /** Claude typo check before splitting — only lessons this run splits whose script hasn't been proofread yet. */
  proofread: boolean;
  /** Re-split lessons whose script changed since the split. Deletes their translations and audio. Default false. */
  resplitStale: boolean;
}

export type SplitAction = "split" | "resplit" | "skip";

export interface LessonSplitPlan {
  lessonId: string;
  status: LessonReadinessStatus;
  action: SplitAction;
  /** Why a lesson is skipped; null otherwise. */
  reason: string | null;
  /** How the lesson would be cut; null when skipped. */
  granularity: SegmentGranularity | null;
  /** Would be proofread before splitting. */
  proofread: boolean;
  /** What a re-split deletes; null unless action is "resplit". */
  loss: ResplitLoss | null;
}

export interface CourseSplitPlan {
  lessons: LessonSplitPlan[];
  totals: {
    split: number;
    resplit: number;
    skipped: number;
    proofread: number;
    /** Summed over the re-split lessons. */
    loss: ResplitLoss;
  };
}

const SKIP_REASONS = {
  split: "already split",
  "no-script": "no script",
  stale: "script changed since split; re-split not requested",
} as const;

/**
 * What a course split does with each lesson. Not split: split it. Stale:
 * re-split only when resplitStale is on. Split: leave it (switching
 * granularity is a per-lesson re-split). No script: skip and list it. Used by
 * the job and by its dryRun preview, so both always agree.
 * `proofreadable`: lessons with script text that hasn't been proofread yet.
 */
export function planCourseSplit(readiness: LessonReadiness[], options: CourseSplitOptions, proofreadable: Set<string>): CourseSplitPlan {
  const lessons = readiness.map((r): LessonSplitPlan => {
    const action: SplitAction =
      r.status === "not-split" ? "split" : r.status === "stale" && options.resplitStale ? "resplit" : "skip";
    if (action === "skip") {
      return { lessonId: r.lessonId, status: r.status, action, reason: SKIP_REASONS[r.status as keyof typeof SKIP_REASONS], granularity: null, proofread: false, loss: null };
    }
    return {
      lessonId: r.lessonId,
      status: r.status,
      action,
      reason: null,
      granularity: options.granularity ?? (action === "resplit" ? r.granularity : null) ?? "segment",
      proofread: options.proofread && proofreadable.has(r.lessonId),
      loss: action === "resplit" ? r.loss : null,
    };
  });

  const loss: ResplitLoss = { segments: 0, translations: {}, activeClips: 0 };
  for (const l of lessons) {
    if (!l.loss) continue;
    loss.segments += l.loss.segments;
    loss.activeClips += l.loss.activeClips;
    for (const [language, n] of Object.entries(l.loss.translations)) loss.translations[language] = (loss.translations[language] ?? 0) + n;
  }
  const countOf = (a: SplitAction) => lessons.filter((l) => l.action === a).length;
  return {
    lessons,
    totals: { split: countOf("split"), resplit: countOf("resplit"), skipped: countOf("skip"), proofread: lessons.filter((l) => l.proofread).length, loss },
  };
}
