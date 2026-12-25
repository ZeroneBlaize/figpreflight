export type JournalId = 'nature' | 'ieee' | 'elsevier' | 'agu' | 'neurips';
export type ColumnLayout = 'single' | 'double';
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info';
export type VisionMode = 'normal' | 'deuteranopia' | 'protanopia' | 'tritanopia' | 'grayscale';

export interface JournalPreset {
  id: JournalId;
  name: string;
  singleMm: number;
  doubleMm: number;
  minHalftoneDpi: number;
  recommendedLineArtDpi: number;
  maxFileMb: number;
}

export interface MetadataEntry {
  source: string;
  key: string;
  value: string;
  isIdentityLeak: boolean;
  reason?: string;
}

export interface MetadataAudit {
  fileFormat: 'png' | 'jpeg' | 'pdf' | 'other';
  entries: MetadataEntry[];
  leakCount: number;
  embeddedDpiX: number | null;
  embeddedDpiY: number | null;
  canLosslessScrub: boolean;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ContrastPair {
  a: RgbColor;
  b: RgbColor;
  normalDeltaE: number;
  deutanDeltaE: number;
  protanDeltaE: number;
  tritanDeltaE: number;
  grayDeltaE: number;
  collapsesIn: ('deuteranopia' | 'protanopia' | 'tritanopia' | 'grayscale')[];
}

export interface ColorAudit {
  dominantColors: RgbColor[];
  hueCoverage: {
    red: number;
    yellow: number;
    green: number;
    cyan: number;
    blue: number;
  };
  jetRiskScore: number; // 0..100
  usesRainbowOrJet: boolean;
  usesRedGreenOnly: boolean;
  collapsedPairs: ContrastPair[];
  minDeutanDeltaE: number | null;
  minGrayDeltaE: number | null;
}

export interface CriterionResult {
  id: 'dpi' | 'colormap' | 'cvd' | 'grayscale' | 'metadata' | 'format';
  label: string;
  status: CheckStatus;
  summary: string;
  detail: string;
  fix?: string;
}

export interface FigureAuditReport {
  fileName: string;
  fileBytes: number;
  widthPx: number;
  heightPx: number;
  journal: JournalPreset;
  column: ColumnLayout;
  effectiveDpi: number;
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  criteria: CriterionResult[];
  colorAudit: ColorAudit | null;
  metadataAudit: MetadataAudit;
}
