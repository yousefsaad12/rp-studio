import type { Difficulty } from "@rp-studio/shared";
import type { GraderReport } from "./types.js";

export type AttemptGrade = "S" | "A" | "B" | "C" | "D" | "F";

export type CodeforcesRank =
  | "Unrated"
  | "Newbie"
  | "Pupil"
  | "Specialist"
  | "Expert"
  | "Candidate Master"
  | "Master";

export interface AttemptEvaluation {
  grade: AttemptGrade;
  label: string;
  baseRating: number;
  performanceRating: number;
  rank: CodeforcesRank;
}

export const DIFFICULTY_BASE_RATING: Record<Difficulty, number> = {
  entry: 1000,
  junior: 1200,
  mid: 1500,
  senior: 1900,
};

const DEFAULT_BASE_RATING = 1200;
const MAX_SPEED_BONUS = 200;
const MAX_OVERTIME_PENALTY = 200;
const BASELINE_REGRESSION_PENALTY = 200;

export function getCodeforcesRank(rating: number): CodeforcesRank {
  if (rating <= 0) return "Unrated";
  if (rating < 1200) return "Newbie";
  if (rating < 1400) return "Pupil";
  if (rating < 1600) return "Specialist";
  if (rating < 1900) return "Expert";
  if (rating < 2100) return "Candidate Master";
  return "Master";
}

function isWithinTimebox(report: GraderReport): boolean {
  if (
    report.elapsedMinutes === undefined ||
    report.elapsedMinutes === null ||
    report.timeboxMinutes === undefined
  ) {
    return true;
  }
  return report.elapsedMinutes <= report.timeboxMinutes;
}

function computeTimeAdjustment(report: GraderReport): number {
  const { elapsedMinutes, timeboxMinutes } = report;
  if (
    elapsedMinutes === undefined ||
    elapsedMinutes === null ||
    timeboxMinutes === undefined ||
    timeboxMinutes <= 0
  ) {
    return 0;
  }

  if (elapsedMinutes > timeboxMinutes) {
    const overtime = elapsedMinutes - timeboxMinutes;
    return -Math.min(MAX_OVERTIME_PENALTY, Math.round(overtime * 2));
  }

  if (report.score.percentage === 100) {
    const remainingRatio = Math.max(
      0,
      Math.min(1, (timeboxMinutes - elapsedMinutes) / timeboxMinutes),
    );
    return Math.round(remainingRatio * MAX_SPEED_BONUS);
  }

  return 0;
}

function resolveGrade(
  percentage: number,
  baselineBroken: boolean,
  withinTimebox: boolean,
): { grade: AttemptGrade; label: string } {
  if (baselineBroken) {
    return percentage >= 25
      ? { grade: "D", label: "Baseline Regressed" }
      : { grade: "F", label: "Baseline Regressed" };
  }
  if (percentage === 100 && withinTimebox) {
    return { grade: "S", label: "Mastered" };
  }
  if (percentage === 100) {
    return { grade: "A", label: "Strong (Over Timebox)" };
  }
  if (percentage >= 90) return { grade: "A", label: "Strong" };
  if (percentage >= 75) return { grade: "B", label: "Solid" };
  if (percentage >= 50) return { grade: "C", label: "Developing" };
  if (percentage >= 25) return { grade: "D", label: "Needs Work" };
  return { grade: "F", label: "Incomplete" };
}

export function evaluateAttemptRating(report: GraderReport): AttemptEvaluation {
  const baseRating = report.difficulty
    ? DIFFICULTY_BASE_RATING[report.difficulty]
    : DEFAULT_BASE_RATING;

  if (!report.integrity.ok) {
    return {
      grade: "F",
      label: "Invalid (Integrity Failed)",
      baseRating,
      performanceRating: 0,
      rank: "Unrated",
    };
  }

  const percentage = Math.max(0, Math.min(100, report.score.percentage));
  const baselineBroken =
    report.baseline !== null && report.baseline.status !== "pass";
  const withinTimebox = isWithinTimebox(report);
  const { grade, label } = resolveGrade(
    percentage,
    baselineBroken,
    withinTimebox,
  );

  if (percentage === 0) {
    return {
      grade,
      label,
      baseRating,
      performanceRating: 0,
      rank: "Unrated",
    };
  }

  const scorePenalty = Math.round((100 - percentage) * 6);
  const timeAdjustment = baselineBroken ? 0 : computeTimeAdjustment(report);
  const regressionPenalty = baselineBroken ? BASELINE_REGRESSION_PENALTY : 0;

  const performanceRating = Math.max(
    0,
    baseRating - scorePenalty + timeAdjustment - regressionPenalty,
  );

  return {
    grade,
    label,
    baseRating,
    performanceRating,
    rank: getCodeforcesRank(performanceRating),
  };
}

