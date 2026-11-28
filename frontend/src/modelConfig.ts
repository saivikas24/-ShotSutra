import type { ModelVersion } from './types/prediction';

const version = (import.meta.env.VITE_SHOTSUTRA_MODEL_VERSION ?? 'v4').trim().toLowerCase();
if (version !== 'v3' && version !== 'v4') {
  throw new Error('VITE_SHOTSUTRA_MODEL_VERSION must be v3 or v4.');
}

export const modelVersion: ModelVersion = version;
export const modelLabel = modelVersion.toUpperCase();
export const modelApiBase = modelVersion === 'v4' ? '/api/v4' : '/api';

export const modelProfiles = {
  v3: { architecture: 'EfficientNet-B0 + GRU', frames: 16, accuracy: 65.96, macroF1: 65.48 },
  v4: { architecture: 'EfficientNetV2-S + GRU', frames: 15, accuracy: 76.45, macroF1: 75.52 },
} as const;

export const modelProfile = modelProfiles[modelVersion];
