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
  science: {
    id: 'science',
    name: 'Science / Science Advances',
    singleMm: 57,
    doubleMm: 121,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
  cell: {
    id: 'cell',
    name: 'Cell Press',
    singleMm: 85,
    doubleMm: 174,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 15,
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
  springer: {
    id: 'springer',
    name: 'Springer Nature / LNCS',
    singleMm: 84,
    doubleMm: 174,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
  },
  plos: {
    id: 'plos',
    name: 'PLOS ONE / PLOS Biology',
    singleMm: 83,
    doubleMm: 173.5,
    minHalftoneDpi: 300,
    recommendedLineArtDpi: 600,
    maxFileMb: 10,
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

export const GRAPHICAL_ABSTRACT_MM = 132;

export function resolveTargetWidthMm(
  preset: JournalPreset,
  column: ColumnLayout,
  customWidthMm?: number | null,
): number {
  if (customWidthMm && customWidthMm > 0) return customWidthMm;
  if (column === 'graphical') return GRAPHICAL_ABSTRACT_MM;
  return column === 'single' ? preset.singleMm : preset.doubleMm;
}

export function computeEffectiveDpi(
  widthPx: number,
  preset: JournalPreset,
  column: ColumnLayout,
  customWidthMm?: number | null,
): number {
  const widthMm = resolveTargetWidthMm(preset, column, customWidthMm);
  const widthInches = widthMm / 25.4;
  return widthPx / widthInches;
}
