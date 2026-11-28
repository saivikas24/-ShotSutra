import { cricketShots } from '../data/cricketShots';
import type { ModelVersion, PredictionEntry } from '../types/prediction';

interface CommentaryInput {
  top_class?: string;
  top_score?: number;
  top5?: readonly PredictionEntry[];
  model_version?: ModelVersion;
  sampled_frame_count?: number;
  valid_frame_count?: number;
}

// Presentation heuristics. These thresholds have no calibration meaning.
const CLOSE_MARGIN = 0.10;
const CLEAR_LEAD_MARGIN = 0.20;
const CLEAR_LEAD_SCORE = 0.60;

function isModelScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function buildShotCommentary(result: CommentaryInput) {
  const shotName = result.top_class?.trim();
  if (!shotName) return null;

  const shot = cricketShots.find(item => item.name === shotName);
  const topScore = isModelScore(result.top_score) ? result.top_score : null;
  const alternatives: PredictionEntry[] = [];
  const seen = new Set([shotName]);
  for (const entry of (result.top5 ?? []).slice(0, 5)) {
    const name = entry?.class_name?.trim();
    if (!name || seen.has(name) || !isModelScore(entry.score)) continue;
    seen.add(name);
    alternatives.push({ ...entry, class_name: name });
  }

  // A missing or malformed second row cannot establish the genuine top-two gap.
  const [first, second] = result.top5 ?? [];
  const margin = topScore !== null && first?.class_name === shotName && first.score === topScore &&
    second?.class_name !== shotName && second?.class_name.trim() && isModelScore(second.score) &&
    second.score <= topScore ? topScore - second.score : null;
  const interpretation = margin === null
    ? { label: 'Limited ranking data', guidance: 'The top-two gap is unavailable. Review the clip and any alternatives shown before settling on a label.' }
    : margin <= CLOSE_MARGIN + Number.EPSILON
      ? { label: 'Close prediction', guidance: `Compare ${shotName} with ${second.class_name} while reviewing the clip. Use the corresponding guides where available.` }
      : topScore !== null && topScore >= CLEAR_LEAD_SCORE && margin >= CLEAR_LEAD_MARGIN - Number.EPSILON
        ? { label: 'Clear lead in this ranking', guidance: 'The model ranked the top shot well ahead of the runner-up. Use the guide to review the shot’s defining cues against the clip.' }
        : { label: 'Leading prediction', guidance: 'Review the top shot and runner-up alongside the clip before settling on a label.' };

  const { sampled_frame_count: requested, valid_frame_count: valid } = result;
  const crops = result.model_version === 'v4' && requested !== undefined && valid !== undefined &&
    Number.isSafeInteger(requested) && Number.isSafeInteger(valid) && requested > 0 && valid >= 0 && valid <= requested
    ? { requested, valid, omitted: requested - valid } : null;

  return { shotName, shot, topScore, modelVersion: result.model_version, alternatives, margin, interpretation, crops };
}
