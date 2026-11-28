import { cricketShots } from '../data/cricketShots';
import type { ModelVersion, Prediction } from '../types/prediction';

export interface AnalysisMetadata {
  model_version: ModelVersion;
  checkpoint_epoch: number;
  predicted_shot: string;
  model_score: number;
  requested_frame_count?: number;
  valid_crop_count?: number;
}

export interface SavedAnalysis extends AnalysisMetadata {
  id: string;
  created_at: string;
}

export interface HistoryOptions {
  shotNames: readonly string[];
  ascending: boolean;
  page: number;
}

export interface AccountData {
  getProfile(id: string, signal: AbortSignal): Promise<string | null>;
  saveProfile(id: string, name: string): Promise<void>;
  saveAnalysis(id: string, metadata: AnalysisMetadata, signal: AbortSignal): Promise<void>;
  history(id: string, options: HistoryOptions, signal: AbortSignal): Promise<{ rows: SavedAnalysis[]; total: number }>;
  count(id: string, filter: { shot?: string; since?: string }, signal: AbortSignal): Promise<number>;
  deleteAnalysis(id: string, analysisId: string): Promise<void>;
}

export const HISTORY_PAGE_SIZE = 12;
export const shotNames = cricketShots.map(shot => shot.name);

export function analysisMetadata(result: Prediction): AnalysisMetadata {
  const metadata: AnalysisMetadata = {
    model_version: result.model_version,
    checkpoint_epoch: result.checkpoint_epoch,
    predicted_shot: result.top_class,
    model_score: result.top_score,
  };
  if (result.model_version === 'v4' && Number.isInteger(result.sampled_frame_count) &&
      Number.isInteger(result.valid_frame_count) && result.valid_frame_count >= 1 &&
      result.valid_frame_count <= result.sampled_frame_count && result.sampled_frame_count <= 15) {
    metadata.requested_frame_count = result.sampled_frame_count;
    metadata.valid_crop_count = result.valid_frame_count;
  }
  return metadata;
}

export function matchingShotNames(search: string, shot: string) {
  const query = search.trim().toLowerCase();
  return shotNames.filter(name => (!shot || name === shot) && name.toLowerCase().includes(query));
}

export function weekStart(now = new Date()) {
  const start = new Date(now);
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

export function summarizeCounts(counts: readonly number[]) {
  const distribution = shotNames.map((shot, index) => ({ shot, count: counts[index] ?? 0 }))
    .filter(item => item.count > 0).sort((a, b) => b.count - a.count || a.shot.localeCompare(b.shot));
  return {
    distribution,
    distinct: distribution.length,
    mostFrequent: distribution.filter(item => item.count === distribution[0]?.count).map(item => item.shot),
  };
}
