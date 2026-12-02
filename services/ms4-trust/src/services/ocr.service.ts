import fs from 'fs/promises';
import path from 'path';
import axios from 'axios';
import Tesseract from 'tesseract.js';
import { logger } from '@forsa/common';
import { config } from '../config/env';

export type OcrEvaluationResult = 'MATCH' | 'MISMATCH' | 'UNCERTAIN' | 'EXPIRED_DATE';

export interface DateEvaluationOutcome {
  result: OcrEvaluationResult;
  status: 'AUTO_DECIDED' | 'MANUAL_REVIEW';
  extractedDate: string | null;
  typedDate: string;
  confidence: number;
  rejectionReason?: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, janvier: 1, january: 1,
  feb: 2, fev: 2, fevr: 2, fevrier: 2, février: 2, february: 2,
  mar: 3, mars: 3, march: 3,
  apr: 4, avr: 4, avril: 4, april: 4,
  may: 5, mai: 5,
  jun: 6, juin: 6, june: 6,
  jul: 7, juil: 7, juillet: 7, july: 7,
  aug: 8, aout: 8, août: 8, august: 8,
  sep: 9, sept: 9, septembre: 9, september: 9,
  oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11,
  dec: 12, decembre: 12, décembre: 12, december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * Formats a Date as YYYY-MM-DD in the Africa/Algiers timezone (UTC+1).
 */
export function toAlgiersDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function normalizeTypedDate(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';

  // Pure YYYY-MM-DD date has no timezone offset to shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  // Full ISO timestamp with time/timezone -> convert to Africa/Algiers calendar day
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return toAlgiersDateString(parsed);
    }
  }

  const extracted = extractDateFromText(trimmed);
  return extracted || trimmed;
}

/**
 * Extracts an expiry date in YYYY-MM-DD format from raw OCR text.
 * Prioritizes lines containing expiry keywords (EXP, DLC, DLUO, À consommer...).
 */
export function extractDateFromText(rawText: string): string | null {
  if (!rawText) return null;

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const keywordRegex = /(exp|dlc|dluo|best\s*before|use\s*by|consommer|avant\s*le|valable)/i;
  const prioritized = [
    ...lines.filter((l) => keywordRegex.test(l)),
    ...lines.filter((l) => !keywordRegex.test(l)),
  ];

  for (const segment of prioritized) {
    // 1. YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
    const ymd = segment.match(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/);
    if (ymd) {
      const y = Number(ymd[1]);
      const m = Number(ymd[2]);
      const d = Number(ymd[3]);
      if (isValidCalendarDate(y, m, d)) return formatIsoDate(y, m, d);
    }

    // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY or DD/MM/YY
    const dmy = segment.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
    if (dmy) {
      const d = Number(dmy[1]);
      const m = Number(dmy[2]);
      const rawY = Number(dmy[3]);
      const y = rawY < 100 ? 2000 + rawY : rawY;
      if (isValidCalendarDate(y, m, d)) return formatIsoDate(y, m, d);
    }

    // 3. DD MONTH YYYY (e.g., 25 NOV 2026 / 25 novembre 2026)
    const dMonthY = segment
      .toLowerCase()
      .match(/\b(\d{1,2})\s+([a-zàâäéèêëïîôöùûüç]+)\s+(20\d{2}|\d{2})\b/i);
    if (dMonthY) {
      const d = Number(dMonthY[1]);
      const m = MONTH_MAP[dMonthY[2].toLowerCase()];
      const rawY = Number(dMonthY[3]);
      const y = rawY < 100 ? 2000 + rawY : rawY;
      if (m && isValidCalendarDate(y, m, d)) return formatIsoDate(y, m, d);
    }

    // 4. MM/YYYY or MM-YYYY (interpret as end of month)
    const my = segment.match(/\b(\d{1,2})[\/\-.](20\d{2})\b/);
    if (my) {
      const m = Number(my[1]);
      const y = Number(my[2]);
      if (m >= 1 && m <= 12) {
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return formatIsoDate(y, m, lastDay);
      }
    }
  }

  return null;
}

/**
 * Compares the OCR result and confidence against the merchant's typed expiry date.
 */
export function evaluateExpiryDate(params: {
  typedDate: string;
  extractedDate: string | null;
  confidence: number;
  threshold?: number;
  today?: Date;
}): DateEvaluationOutcome {
  const threshold = params.threshold ?? config.ocrConfidenceThreshold;
  const normalizedTyped = normalizeTypedDate(params.typedDate);
  const todayStr = toAlgiersDateString(params.today ?? new Date());

  if (!params.extractedDate || params.confidence < threshold) {
    return {
      result: 'UNCERTAIN',
      status: 'MANUAL_REVIEW',
      extractedDate: params.extractedDate,
      typedDate: normalizedTyped,
      confidence: Number(params.confidence.toFixed(2)),
    };
  }

  if (params.extractedDate < todayStr) {
    return {
      result: 'EXPIRED_DATE',
      status: 'AUTO_DECIDED',
      extractedDate: params.extractedDate,
      typedDate: normalizedTyped,
      confidence: Number(params.confidence.toFixed(2)),
      rejectionReason: `Date de péremption dépassée détectée sur l'emballage (${params.extractedDate}).`,
    };
  }

  if (params.extractedDate === normalizedTyped) {
    return {
      result: 'MATCH',
      status: 'AUTO_DECIDED',
      extractedDate: params.extractedDate,
      typedDate: normalizedTyped,
      confidence: Number(params.confidence.toFixed(2)),
    };
  }

  return {
    result: 'MISMATCH',
    status: 'AUTO_DECIDED',
    extractedDate: params.extractedDate,
    typedDate: normalizedTyped,
    confidence: Number(params.confidence.toFixed(2)),
    rejectionReason: `Date détectée (${params.extractedDate}) différente de la date saisie (${normalizedTyped}).`,
  };
}

async function fetchImageBuffer(photoUrl: string): Promise<Buffer> {
  if (/^https?:\/\//i.test(photoUrl)) {
    const res = await axios.get<ArrayBuffer>(photoUrl, {
      responseType: 'arraybuffer',
      timeout: 8000,
    });
    return Buffer.from(res.data);
  }

  // Try local path first, otherwise resolve relative URL against MS2
  const localCandidate = path.resolve(photoUrl.replace(/^\//, ''));
  try {
    return await fs.readFile(localCandidate);
  } catch {
    const base = config.ms2BaseUrl.replace(/\/$/, '');
    const rel = photoUrl.startsWith('/') ? photoUrl : `/${photoUrl}`;
    const res = await axios.get<ArrayBuffer>(`${base}${rel}`, {
      responseType: 'arraybuffer',
      timeout: 8000,
    });
    return Buffer.from(res.data);
  }
}

export class OcrService {
  /**
   * Downloads an expiry date image and runs Tesseract.js OCR + date comparison.
   */
  public static async verifyOfferDateImage(params: {
    photoUrl?: string | null;
    typedDate: string;
  }): Promise<DateEvaluationOutcome & { rawOcrText: string }> {
    const normalizedTyped = normalizeTypedDate(params.typedDate);

    if (!params.photoUrl) {
      return {
        result: 'UNCERTAIN',
        status: 'MANUAL_REVIEW',
        extractedDate: null,
        typedDate: normalizedTyped,
        confidence: 0,
        rawOcrText: '',
      };
    }

    try {
      const imageBuffer = await fetchImageBuffer(params.photoUrl);
      const result = await Tesseract.recognize(imageBuffer, 'fra+eng');
      const rawOcrText = result.data.text || '';
      const confidence = Math.max(0, Math.min(1, (result.data.confidence || 0) / 100));
      const extractedDate = extractDateFromText(rawOcrText);

      const outcome = evaluateExpiryDate({
        typedDate: normalizedTyped,
        extractedDate,
        confidence,
      });

      return { ...outcome, rawOcrText };
    } catch (err: any) {
      logger.warn(
        `[MS4-OCR] Analyse impossible pour ${params.photoUrl}, envoi en file manuelle: ${err?.message || err}`
      );
      return {
        result: 'UNCERTAIN',
        status: 'MANUAL_REVIEW',
        extractedDate: null,
        typedDate: normalizedTyped,
        confidence: 0,
        rawOcrText: '',
      };
    }
  }
}
