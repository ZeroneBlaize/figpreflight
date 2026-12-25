import type { ColumnLayout, JournalId, JournalPreset } from '../types/preflight';

export const JOURNAL_PRESETS: Record<JournalId, JournalPreset> = {
  nature: {
    id: 'nature',
    name: 'Nature / Nature Portfolio',
    singleMm: 89,
    doubleMm: 183,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
  ieee: {
    id: 'ieee',
    name: 'IEEE Transactions / Conferences',
    singleMm: 88.9,
    doubleMm: 181.6,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
  elsevier: {
    id: 'elsevier',
    name: 'Elsevier (Computers & Geotechnics, etc.)',
    singleMm: 90,
    doubleMm: 190,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 500,
    maxFileMb: 15,
  },
  agu: {
    id: 'agu',
    name: 'AGU / Copernicus (EGU)',
    singleMm: 85,
    doubleMm: 175,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
  neurips: {
    id: 'neurips',
    name: 'NeurIPS / ICML / ICLR',
    singleMm: 69.8,
    doubleMm: 139.7,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
};

export function computeEffectiveDpi(widthPx: number, preset: JournalPreset, column: ColumnLayout): number {
  const widthMm = column === 'single' ? preset.singleMm : preset.doubleMm;
  const widthInches = widthMm / 25.4;
  return widthPx / widthInches;
}
