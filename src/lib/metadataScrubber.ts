import type { MetadataAudit, MetadataEntry } from '../types/preflight';

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STRIP_PNG_CHUNKS = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);
const PDF_FULL_SCAN_LIMIT = 12 * 1024 * 1024;
const PDF_EDGE_SCAN_BYTES = 600_000;

const IDENTITY_KEYS = new Set([
  'author',
  'creator',
  'artist',
  'copyright',
  'owner',
  'source',
  'comment',
  'description',
  'title',
  'subject',
  'software',
  'producer',
  'xpauthor',
]);

const LEAK_VALUE_RE =
  /(?:\/home\/[A-Za-z0-9._-]+|\/Users\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|orcid\.org\/\d{4})/i;

function classifyLeak(key: string, value: string): { isLeak: boolean; reason?: string } {
  const k = key.trim().toLowerCase();
  if (LEAK_VALUE_RE.test(value)) {
    return { isLeak: true, reason: 'Contains local machine path, email, or ORCID identifier.' };
  }
  if (IDENTITY_KEYS.has(k) && value.trim().length > 0) {
    if (k === 'software' || k === 'producer') {
      return { isLeak: false, reason: 'Tool fingerprint (recommended to strip for blind review).' };
    }
    return { isLeak: true, reason: `Metadata key "${key}" may reveal author or lab identity.` };
  }
  return { isLeak: false };
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

export function isPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function decodeLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + step));
    let s = '';
    for (let j = 0; j < sub.length; j++) s += String.fromCharCode(sub[j]);
    chunks.push(s);
  }
  return chunks.join('');
}

function getPdfScanText(bytes: Uint8Array): string {
  if (bytes.length <= PDF_FULL_SCAN_LIMIT) {
    return decodeLatin1(bytes);
  }
  const head = decodeLatin1(bytes.subarray(0, PDF_EDGE_SCAN_BYTES));
  const tail = decodeLatin1(bytes.subarray(bytes.length - PDF_EDGE_SCAN_BYTES));
  return `${head}\n${tail}`;
}

interface PdfInfoSpan {
  key: string;
  innerStart: number;
  innerEnd: number;
  preview: string;
}

function findPdfInfoSpans(text: string): PdfInfoSpan[] {
  const spans: PdfInfoSpan[] = [];
  const keyRe = /\/(Author|Creator|Producer|Title|Subject|Keywords)\s*([(<])/g;
  let m: RegExpExecArray | null;
  while ((m = keyRe.exec(text)) !== null) {
    const key = m[1];
    const delim = m[2];
    const pos = m.index + m[0].length - 1;
    if (delim === '(') {
      let depth = 1;
      let i = pos + 1;
      while (i < text.length && depth > 0) {
        const ch = text[i];
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '(') depth += 1;
        else if (ch === ')') depth -= 1;
        i += 1;
      }
      if (depth === 0) {
        const innerStart = pos + 1;
        const innerEnd = i - 1;
        const val = text.slice(innerStart, innerEnd);
        if (val.trim().length > 0) {
          spans.push({ key, innerStart, innerEnd, preview: val.trim().slice(0, 200) });
        }
      }
    } else {
      if (text[pos + 1] === '<') continue; // dictionary <<
      const end = text.indexOf('>', pos + 1);
      if (end !== -1 && end - (pos + 1) <= 1024) {
        const innerStart = pos + 1;
        const innerEnd = end;
        const val = text.slice(innerStart, innerEnd);
        if (val.trim().length > 0) {
          spans.push({ key, innerStart, innerEnd, preview: `<${val.trim().slice(0, 180)}>` });
        }
      }
    }
  }
  return spans;
}

export function scanMetadata(bytes: Uint8Array): MetadataAudit {
  if (isPng(bytes)) {
    const entries: MetadataEntry[] = [];
    let embeddedDpiX: number | null = null;
    let embeddedDpiY: number | null = null;

    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const length = readU32BE(bytes, pos);
      const type = decodeLatin1(bytes.subarray(pos + 4, pos + 8));
      const dataStart = pos + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) break;
      const data = bytes.subarray(dataStart, dataEnd);

      if (type === 'pHYs' && length === 9) {
        const ppuX = readU32BE(data, 0);
        const ppuY = readU32BE(data, 4);
        const unit = data[8];
        if (unit === 1 && ppuX > 0 && ppuY > 0) {
          embeddedDpiX = Math.round(ppuX * 0.0254);
          embeddedDpiY = Math.round(ppuY * 0.0254);
        }
      } else if (type === 'tEXt') {
        const nul = data.indexOf(0);
        if (nul > 0) {
          const key = decodeLatin1(data.subarray(0, nul));
          const val = decodeLatin1(data.subarray(nul + 1));
          const check = classifyLeak(key, val);
          entries.push({ source: 'PNG tEXt', key, value: val, isIdentityLeak: check.isLeak, reason: check.reason });
        }
      } else if (type === 'iTXt') {
        const nul = data.indexOf(0);
        if (nul > 0) {
          const key = decodeLatin1(data.subarray(0, nul));
          const rawTail = decodeLatin1(data.subarray(nul + 1)).replace(/\0+/g, ' ').trim();
          const check = classifyLeak(key, rawTail);
          entries.push({
            source: 'PNG iTXt',
            key,
            value: rawTail.slice(0, 240),
            isIdentityLeak: check.isLeak,
            reason: check.reason,
          });
        }
      } else if (type === 'zTXt') {
        const nul = data.indexOf(0);
        const key = nul > 0 ? decodeLatin1(data.subarray(0, nul)) : 'compressed';
        const check = classifyLeak(key, 'compressed');
        entries.push({
          source: 'PNG zTXt',
          key,
          value: `<compressed ${length} bytes>`,
          isIdentityLeak: check.isLeak,
          reason: check.reason || 'Compressed text chunk present.',
        });
      } else if (type === 'eXIf') {
        const raw = decodeLatin1(data).replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 240);
        entries.push({
          source: 'PNG eXIf',
          key: 'EXIF',
          value: raw || `<${length} bytes>`,
          isIdentityLeak: true,
          reason: 'Embedded EXIF block may contain camera, GPS, or author metadata.',
        });
      } else if (type === 'tIME' && length === 7) {
        const yr = (data[0] << 8) | data[1];
        const ts = `${yr}-${String(data[2]).padStart(2, '0')}-${String(data[3]).padStart(2, '0')} ${String(data[4]).padStart(2, '0')}:${String(data[5]).padStart(2, '0')} UTC`;
        entries.push({
          source: 'PNG tIME',
          key: 'Timestamp',
          value: ts,
          isIdentityLeak: false,
          reason: 'Modification timestamp chunk.',
        });
      }

      if (type === 'IEND') break;
      pos = dataEnd + 4;
    }

    return {
      fileFormat: 'png',
      entries,
      leakCount: entries.filter((e) => e.isIdentityLeak).length,
      embeddedDpiX,
      embeddedDpiY,
      canLosslessScrub: true,
    };
  }

  if (isJpeg(bytes)) {
    const entries: MetadataEntry[] = [];
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (segLen < 2 || pos + 2 + segLen > bytes.length) break;
      const segData = bytes.subarray(pos + 4, pos + 2 + segLen);

      if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
        const label = marker === 0xe1 ? 'JPEG APP1 (EXIF/XMP)' : marker === 0xed ? 'JPEG APP13 (IPTC)' : 'JPEG COM';
        const ascii = decodeLatin1(segData).replace(/[^\x20-\x7e]+/g, ' ').trim();
        const leakMatch = LEAK_VALUE_RE.test(ascii) || /author|creator|artist|copyright/i.test(ascii);
        entries.push({
          source: label,
          key: marker === 0xfe ? 'Comment' : 'Metadata Segment',
          value: ascii.slice(0, 220) || `<${segLen} bytes>`,
          isIdentityLeak: leakMatch || marker === 0xe1,
          reason: 'Embedded EXIF/XMP/IPTC or comment metadata segment.',
        });
      }

      pos += 2 + segLen;
    }

    return {
      fileFormat: 'jpeg',
      entries,
      leakCount: entries.filter((e) => e.isIdentityLeak).length,
      embeddedDpiX: null,
      embeddedDpiY: null,
      canLosslessScrub: true,
    };
  }

  if (isPdf(bytes)) {
    const text = getPdfScanText(bytes);
    const entries: MetadataEntry[] = [];

    for (const span of findPdfInfoSpans(text)) {
      const check = classifyLeak(span.key, span.preview);
      entries.push({
        source: 'PDF Info',
        key: span.key,
        value: span.preview,
        isIdentityLeak: check.isLeak,
        reason: check.reason,
      });
    }

    const xmpRe = /<\?xpacket[^>]*\?>([\s\S]*?)<\?xpacket\s+end=[^>]*\?>/g;
    let xm: RegExpExecArray | null;
    while ((xm = xmpRe.exec(text)) !== null) {
      const body = xm[1].trim();
      if (body.length > 0) {
        const isLeak =
          LEAK_VALUE_RE.test(body) || /dc:creator|xmp:CreatorTool|pdf:Author|pdf:Producer/i.test(body);
        entries.push({
          source: 'PDF XMP',
          key: 'xpacket',
          value: `<XMP ${body.length} bytes>`,
          isIdentityLeak: isLeak,
          reason: isLeak ? 'XMP packet may contain author/creator tool metadata.' : 'Embedded XMP metadata packet.',
        });
      }
    }

    const pathMatches = text.match(LEAK_VALUE_RE);
    if (pathMatches) {
      entries.push({
        source: 'PDF Stream',
        key: 'Embedded Path/ID',
        value: pathMatches[0],
        isIdentityLeak: true,
        reason: 'Contains local filesystem path, email, or ORCID inside PDF metadata.',
      });
    }

    let widthMm: number | null = null;
    let heightMm: number | null = null;
    const mediaBoxMatch = text.match(
      /\/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/,
    );
    if (mediaBoxMatch) {
      const x0 = Number.parseFloat(mediaBoxMatch[1]);
      const y0 = Number.parseFloat(mediaBoxMatch[2]);
      const x1 = Number.parseFloat(mediaBoxMatch[3]);
      const y1 = Number.parseFloat(mediaBoxMatch[4]);
      const wPt = Math.abs(x1 - x0);
      const hPt = Math.abs(y1 - y0);
      if (wPt > 1 && hPt > 1) {
        widthMm = Number(((wPt * 25.4) / 72).toFixed(1));
        heightMm = Number(((hPt * 25.4) / 72).toFixed(1));
      }
    }
    const type3Matches = text.match(/\/Subtype\s*\/Type3\b/g);
    const type3FontCount = type3Matches ? type3Matches.length : 0;

    return {
      fileFormat: 'pdf',
      entries,
      leakCount: entries.filter((e) => e.isIdentityLeak).length,
      embeddedDpiX: null,
      embeddedDpiY: null,
      canLosslessScrub: true,
      pdfInfo: {
        widthMm,
        heightMm,
        hasType3Fonts: type3FontCount > 0,
        type3FontCount,
      },
    };
  }

  return {
    fileFormat: 'other',
    entries: [],
    leakCount: 0,
    embeddedDpiX: null,
    embeddedDpiY: null,
    canLosslessScrub: false,
  };
}

/**
 * Losslessly strip ancillary metadata chunks (tEXt, iTXt, zTXt, eXIf, tIME) from a PNG
 * without re-encoding image pixel data.
 */
export function scrubPngLossless(bytes: Uint8Array): Uint8Array {
  if (!isPng(bytes)) {
    throw new Error('Input is not a valid PNG binary.');
  }
  const kept: Uint8Array[] = [PNG_SIG];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = readU32BE(bytes, pos);
    const type = decodeLatin1(bytes.subarray(pos + 4, pos + 8));
    const chunkEnd = pos + 12 + length;
    if (chunkEnd > bytes.length) break;
    if (!STRIP_PNG_CHUNKS.has(type)) {
      kept.push(bytes.subarray(pos, chunkEnd));
    }
    if (type === 'IEND') break;
    pos = chunkEnd;
  }

  const totalLen = kept.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const part of kept) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

/**
 * Losslessly strip EXIF/XMP/IPTC/COM segments from a JPEG while keeping compressed image scans intact.
 */
export function scrubJpegLossless(bytes: Uint8Array): Uint8Array {
  if (!isJpeg(bytes)) {
    throw new Error('Input is not a valid JPEG binary.');
  }
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) {
      parts.push(bytes.subarray(pos));
      break;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xda) {
      parts.push(bytes.subarray(pos));
      break;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(pos, pos + 2));
      break;
    }
    const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
    const segEnd = pos + 2 + segLen;
    if (segLen < 2 || segEnd > bytes.length) {
      parts.push(bytes.subarray(pos));
      break;
    }
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) {
      parts.push(bytes.subarray(pos, segEnd));
    }
    pos = segEnd;
  }

  const totalLen = parts.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

/**
 * Byte-length-preserving PDF metadata scrubber keeping all xref offsets 100% valid.
 * Replaces /Author, /Creator, /Producer, /Title, /Subject, /Keywords string payloads
 * and <?xpacket ...?> XMP bodies with equal-length ASCII spaces (0x20).
 */
export function scrubPdfLossless(bytes: Uint8Array): Uint8Array {
  if (!isPdf(bytes)) {
    throw new Error('Input is not a valid PDF binary.');
  }
  const out = new Uint8Array(bytes);
  const text = decodeLatin1(bytes);

  for (const span of findPdfInfoSpans(text)) {
    for (let i = span.innerStart; i < span.innerEnd; i++) {
      out[i] = 0x20;
    }
  }

  const xmpRe = /<\?xpacket[^>]*\?>([\s\S]*?)<\?xpacket\s+end=[^>]*\?>/g;
  let xm: RegExpExecArray | null;
  while ((xm = xmpRe.exec(text)) !== null) {
    const startIdx = xm.index + xm[0].indexOf(xm[1]);
    const endIdx = startIdx + xm[1].length;
    for (let i = startIdx; i < endIdx; i++) {
      out[i] = 0x20;
    }
  }

  return out;
}

/** Inject a PNG tEXt chunk cleanly before IEND (used for realistic double-blind demo fixtures & tests). */
export function injectPngTextChunk(bytes: Uint8Array, keyword: string, text: string): Uint8Array {
  if (!isPng(bytes)) throw new Error('Expected valid PNG bytes.');
  const keyBytes = new TextEncoder().encode(keyword);
  const valBytes = new TextEncoder().encode(text);
  const payload = new Uint8Array(keyBytes.length + 1 + valBytes.length);
  payload.set(keyBytes, 0);
  payload[keyBytes.length] = 0;
  payload.set(valBytes, keyBytes.length + 1);

  const chunk = new Uint8Array(12 + payload.length);
  writeU32BE(chunk, 0, payload.length);
  chunk[4] = 0x74;
  chunk[5] = 0x45;
  chunk[6] = 0x58;
  chunk[7] = 0x74;
  chunk.set(payload, 8);
  const crc = crc32(chunk.subarray(4, 8 + payload.length));
  writeU32BE(chunk, 8 + payload.length, crc);

  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const len = readU32BE(bytes, pos);
    const type = decodeLatin1(bytes.subarray(pos + 4, pos + 8));
    if (type === 'IEND') {
      const out = new Uint8Array(bytes.length + chunk.length);
      out.set(bytes.subarray(0, pos), 0);
      out.set(chunk, pos);
      out.set(bytes.subarray(pos), pos + chunk.length);
      return out;
    }
    pos += 12 + len;
  }
  return bytes;
}
