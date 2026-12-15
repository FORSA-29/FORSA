import fs from 'fs/promises';
import path from 'path';
import axios from 'axios';
import { createWorker, Worker } from 'tesseract.js';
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
  // Arabic month names, including the Algerian dialect forms used on local
  // packaging (جانفي، فيفري، جوان، جويلية، أوت...).
  'جانفي': 1, 'يناير': 1,
  'فيفري': 2, 'فبراير': 2,
  'مارس': 3,
  'أفريل': 4, 'أبريل': 4,
  'ماي': 5, 'مايو': 5,
  'جوان': 6, 'يونيو': 6,
  'جويلية': 7, 'يوليو': 7,
  'أوت': 8, 'أغسطس': 8,
  'سبتمبر': 9,
  'أكتوبر': 10,
  'نوفمبر': 11,
  'ديسمبر': 12,
};

let sharedWorkerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = createWorker('fra+eng').catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

/**
 * Separate Arabic worker, created lazily only as a fallback when the Latin
 * pipeline finds no date. Mixing ara into the main worker was measured to
 * degrade Latin dot-matrix stamps (Arabic glyphs hallucinated from dots,
 * e.g. "04-09-26" -> "04702756"), so Arabic runs on its own worker and
 * never interferes with Latin results.
 */
let arabicWorkerPromise: Promise<Worker> | null = null;

async function getArabicOcrWorker(): Promise<Worker> {
  if (!arabicWorkerPromise) {
    arabicWorkerPromise = createWorker('ara+eng').catch((err) => {
      arabicWorkerPromise = null;
      throw err;
    });
  }
  return arabicWorkerPromise;
}

export async function terminateOcrWorker(): Promise<void> {
  for (const [promise, reset] of [
    [sharedWorkerPromise, () => (sharedWorkerPromise = null)],
    [arabicWorkerPromise, () => (arabicWorkerPromise = null)],
  ] as const) {
    if (!promise) continue;
    try {
      const worker = await promise;
      await worker.terminate();
    } catch {
      // ignore cleanup error
    } finally {
      reset();
    }
  }
}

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

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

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
 * Expiry labels that may precede an expiry date on packaging, including the
 * stamped codes found on cans/bottles: EXP, DLC, DLUO, BB (best before),
 * BBF/BBE (best-before...), "best before", "use by", "à consommer...",
 * "avant le", "valable"...
 */
const EXPIRY_LABEL_REGEX =
  /(?:^|[^a-z])(bbf|bbe|bb|exp|dlc|dluo)(?:[^a-z]|$)|\b(best\s*before|use\s*by|consomm\w*|avant|valable|p[ée]rem\w*|perim\w*|date\s+limite|expiry|expir\w*)|(انتهاء الصلاحية|انتهاء|الصلاحية|صلاحية|ينتهي|يصلح حتى|صالح حتى)/i;

/**
 * Production/manufacturing labels whose date is NOT an expiry date, e.g.
 * "P:05/06/25" (production) on a can lid next to "BB:04/09/26" (best before).
 */
const PRODUCTION_LABEL_REGEX =
  /(?:^|[^a-z])(p|prod|mfg|fab)(?:\s*[:.\-]|\s+)|\b(production|fabrication|manufactur\w*)\b|(تاريخ الإنتاج|الإنتاج|انتاج|تعبئة)/i;

interface DateCandidate {
  isoDate: string;
  /** Global order (line, then position) used as tie-breaker. */
  order: number;
  score: number;
  production: boolean;
}

/** Converts OCR-confused digits (O->0, l/I/|->1, Arabic-Indic ٠-٩/۰-۹) inside date tokens. */
function ocrDigitsToNumber(token: string): number {
  const normalized = token
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
  return Number(normalized);
}

const DIGITS = '[0-9OoIl|]';

/** Maps Arabic-Indic digits (٠-٩, ۰-۹) to ASCII so date regexes (\b) apply. */
function normalizeArabicIndicDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Extracts an expiry date in YYYY-MM-DD format from raw OCR text.
 *
 * Every date in the text is collected as a candidate and scored from the label
 * immediately preceding it (since the previous date on the same line):
 * expiry labels (EXP, DLC, DLUO, BB, BBF, BBE, best before...) score high,
 * production labels (P:, PROD, MFG...) are discarded when another candidate
 * exists, and unlabeled dates are kept as a fallback. This matters on real
 * packaging such as a can lid: "P:05/06/25 BB:04/09/26" must yield the BB
 * date (2026-09-04), not the production date on the same line. A lone
 * production date yields null instead of a misleading expiry date.
 */
export function extractDateFromText(rawText: string): string | null {
  if (!rawText) return null;

  const lines = normalizeArabicIndicDigits(rawText)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  interface RawMatch {
    start: number;
    end: number;
    isoDate: string;
  }

  const patterns: Array<{ regex: RegExp; parse: (m: RegExpMatchArray) => string | null }> = [
    {
      regex: new RegExp(`\\b(20\\d{2})[/\\-.](${DIGITS}{1,2})[/\\-.](${DIGITS}{1,2})\\b`, 'g'),
      parse: (m) => {
        const y = Number(m[1]);
        const mo = ocrDigitsToNumber(m[2]);
        const d = ocrDigitsToNumber(m[3]);
        return isValidCalendarDate(y, mo, d) ? formatIsoDate(y, mo, d) : null;
      },
    },
    {
      regex: new RegExp(`\\b(${DIGITS}{1,2})[/\\-.](${DIGITS}{1,2})[/\\-.](${DIGITS}{2,4})\\b`, 'g'),
      parse: (m) => {
        const d = ocrDigitsToNumber(m[1]);
        const mo = ocrDigitsToNumber(m[2]);
        const rawY = ocrDigitsToNumber(m[3]);
        const y = rawY < 100 ? 2000 + rawY : rawY;
        return isValidCalendarDate(y, mo, d) ? formatIsoDate(y, mo, d) : null;
      },
    },
    {
      regex: /\b(\d{1,2})\s+([a-zàâäéèêëïîôöùûüç\u0600-\u06FF]+)\s+(20\d{2}|\d{2})\b/gi,
      parse: (m) => {
        const d = Number(m[1]);
        const mo = MONTH_MAP[m[2].toLowerCase()];
        const rawY = Number(m[3]);
        const y = rawY < 100 ? 2000 + rawY : rawY;
        return mo && isValidCalendarDate(y, mo, d) ? formatIsoDate(y, mo, d) : null;
      },
    },
    {
      regex: new RegExp(`\\b(${DIGITS}{1,2})[/\\-.](20\\d{2})\\b`, 'g'),
      parse: (m) => {
        const mo = ocrDigitsToNumber(m[1]);
        const y = Number(m[2]);
        if (mo < 1 || mo > 12) return null;
        const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        return formatIsoDate(y, mo, lastDay);
      },
    },
    {
      // MM/AA expiry stamps are common on imported/dry goods in Algeria
      // ("BB 09/26"). Overlap filtering keeps the longer DMY match when the
      // text is actually a full date ("05/06/25").
      regex: new RegExp(`\\b(${DIGITS}{1,2})[/\\-.](${DIGITS}{2})\\b`, 'g'),
      parse: (m) => {
        const mo = ocrDigitsToNumber(m[1]);
        const y = 2000 + ocrDigitsToNumber(m[2]);
        if (mo < 1 || mo > 12) return null;
        const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        return formatIsoDate(y, mo, lastDay);
      },
    },
  ];

  const candidates: DateCandidate[] = [];

  lines.forEach((line, lineIndex) => {
    const matches: RawMatch[] = [];
    for (const { regex, parse } of patterns) {
      regex.lastIndex = 0;
      for (const m of line.matchAll(regex)) {
        const isoDate = parse(m as unknown as RegExpMatchArray);
        if (!isoDate || m.index === undefined) continue;
        matches.push({ start: m.index, end: m.index + m[0].length, isoDate });
      }
    }
    // Keep non-overlapping matches, earliest (then longest) first.
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    const kept: RawMatch[] = [];
    let lastEnd = -1;
    for (const match of matches) {
      if (match.start < lastEnd) continue;
      kept.push(match);
      lastEnd = match.end;
    }

    kept.forEach((match, keptIndex) => {
      const contextStart = keptIndex > 0 ? kept[keptIndex - 1].end : 0;
      const contextTail = line.slice(contextStart, match.start).slice(-30);
      const expiry = EXPIRY_LABEL_REGEX.test(contextTail);
      const production = !expiry && PRODUCTION_LABEL_REGEX.test(contextTail);
      const lineHasExpiryBefore = EXPIRY_LABEL_REGEX.test(line.slice(0, match.start));
      candidates.push({
        isoDate: match.isoDate,
        order: lineIndex * 1000 + match.start,
        score: expiry ? 100 : lineHasExpiryBefore ? 40 : production ? -100 : 0,
        production,
      });
    });
  });

  if (candidates.length === 0) return null;

  // A production-only date (e.g. "P:05/06/25" alone) is not an expiry date.
  const usable = candidates.filter((c) => !c.production);
  if (usable.length === 0) return null;

  usable.sort((a, b) => b.score - a.score || a.order - b.order);
  return usable[0].isoDate;
}

export interface OcrWord {
  text: string;
  /** Word confidence on a 0..1 scale. */
  confidence: number;
}

export interface OcrAttemptResult {
  label: string;
  text: string;
  /** Global (whole image) confidence on a 0..1 scale. */
  confidence: number;
  words?: OcrWord[];
}

/**
 * Confidence of the word(s) forming `extractedDate` (0..1), or null when no
 * word matches it. Stamp photos contain lots of junk (background, watermark)
 * that drags the global confidence down even when the date itself was read
 * perfectly, so the date words are a far better trust signal than the global
 * score. Split dates ("17" "03" "2026") are handled via consecutive windows.
 */
export function dateWordConfidence(
  words: OcrWord[] | undefined,
  extractedDate: string | null,
): number | null {
  if (!words || words.length === 0 || !extractedDate) return null;
  const confidences: number[] = [];

  for (let i = 0; i < words.length; i++) {
    if (extractDateFromText(words[i].text) === extractedDate) {
      confidences.push(words[i].confidence);
      continue;
    }
    for (let size = 2; size <= 3 && i + size <= words.length; size++) {
      const windowWords = words.slice(i, i + size);
      if (!windowWords.every((w) => /^[0-9OoIl|]+$/.test(w.text.trim()))) continue;
      if (extractDateFromText(windowWords.map((w) => w.text.trim()).join('-')) === extractedDate) {
        confidences.push(
          windowWords.reduce((sum, w) => sum + w.confidence, 0) / windowWords.length,
        );
      }
    }
  }

  if (confidences.length === 0) return null;
  return Math.max(0, Math.min(1, Math.max(...confidences)));
}

/** Effective confidence of one OCR attempt: date-word confidence when available. */
export function attemptDateConfidence(attempt: OcrAttemptResult): {
  extractedDate: string | null;
  confidence: number;
} {
  const extractedDate = extractDateFromText(attempt.text);
  const wordConfidence = dateWordConfidence(attempt.words, extractedDate);
  return {
    extractedDate,
    confidence: wordConfidence !== null ? wordConfidence : attempt.confidence,
  };
}

/**
 * Picks the best OCR attempt: attempts that yielded a date win over attempts
 * that did not, then the highest effective (date-word) confidence wins.
 */
export function selectBestOcrAttempt(
  attempts: OcrAttemptResult[],
): { label: string; text: string; confidence: number; extractedDate: string | null } | null {
  let best: { label: string; text: string; confidence: number; extractedDate: string | null } | null =
    null;
  let bestHasDate = false;

  for (const attempt of attempts) {
    const { extractedDate, confidence } = attemptDateConfidence(attempt);
    const hasDate = extractedDate !== null;
    if (
      !best ||
      (hasDate && !bestHasDate) ||
      (hasDate === bestHasDate && confidence > best.confidence)
    ) {
      best = { label: attempt.label, text: attempt.text, confidence, extractedDate };
      bestHasDate = hasDate;
    }
  }

  return best;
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

/**
 * Resolves and fetches an offer date image safely (prevents SSRF and path traversal).
 * - External URLs are restricted strictly to the MS2_BASE_URL origin (no redirects).
 * - /media/... paths are resolved against MS2_BASE_URL.
 * - Relative local filenames are restricted strictly inside config.uploadDir.
 */
export async function fetchImageBuffer(photoUrl: string): Promise<Buffer> {
  const trimmed = (photoUrl || '').trim();
  if (!trimmed) {
    throw new Error('URL de photo vide.');
  }

  const allowedBase = new URL(config.ms2BaseUrl);

  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== allowedBase.protocol || parsed.host !== allowedBase.host) {
      throw new Error(
        `Origine photo non autorisée (SSRF bloquée) : ${parsed.origin}`
      );
    }
    const res = await axios.get<ArrayBuffer>(parsed.toString(), {
      responseType: 'arraybuffer',
      timeout: 8000,
      maxRedirects: 0,
    });
    return Buffer.from(res.data);
  }

  if (trimmed.includes('..') || trimmed.includes('\\')) {
    throw new Error('Chemin de fichier non autorisé.');
  }

  // MS2 public media path (/media/...) -> fetch over HTTP from MS2_BASE_URL
  if (trimmed.startsWith('/media/')) {
    const target = new URL(trimmed, allowedBase);
    if (target.host !== allowedBase.host) {
      throw new Error(`Origine photo non autorisée : ${target.origin}`);
    }
    const res = await axios.get<ArrayBuffer>(target.toString(), {
      responseType: 'arraybuffer',
      timeout: 8000,
      maxRedirects: 0,
    });
    return Buffer.from(res.data);
  }

  // Reject arbitrary absolute filesystem paths (/etc/passwd, C:\...)
  if (path.isAbsolute(trimmed) || trimmed.startsWith('/')) {
    throw new Error('Chemin absolu refusé pour la lecture locale.');
  }

  const baseDir = path.resolve(config.uploadDir);
  const resolved = path.resolve(baseDir, trimmed);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Chemin hors du répertoire uploads autorisé.');
  }

  return fs.readFile(resolved);
}

export interface RecognizedDateImage {
  rawOcrText: string;
  /** Effective (date-word) confidence of the winning attempt, 0..1. */
  confidence: number;
  extractedDate: string | null;
  attempts: Array<{ label: string; text: string; confidence: number; extractedDate: string | null }>;
}

/**
 * Runs Tesseract over an image buffer until a trustworthy expiry date is found.
 *
 * Plain Tesseract on a raw phone photo fails on stamped packaging: dot-matrix
 * characters are discontinuous, the text is often tilted and covers a small
 * part of the frame (measured on real samples: "BBF 17/03/2026" and
 * "P:05/06/25 BB:04/09/26" both read as junk, 0 dates). So, after a raw
 * attempt (kept for backward compatibility), a bounded series of
 * preprocessed attempts is tried — grayscale + contrast normalization +
 * upscaling to 1600px, optional blur+threshold (which reconnects dot-matrix
 * dots), rotations (stamped text is rarely horizontal) and sparse-text PSM 11
 * — stopping as soon as a date is extracted with confidence >= threshold.
 * `sharp` is loaded dynamically: if its native binary is unavailable, only
 * the raw attempt runs and the caller falls back to manual review.
 * If the Latin (fra+eng) pipeline finds no date, the same pipeline is
 * retried on a separate Arabic (ara+eng) worker for Arabic-only stamps.
 */
/**
 * Serializes OCR runs: the Tesseract worker is shared and its parameters
 * (page segmentation mode) are global to it, so concurrent verifications
 * must not interleave setParameters/recognize pairs.
 */
let ocrRunQueue: Promise<unknown> = Promise.resolve();
function withOcrLock<T>(run: () => Promise<T>): Promise<T> {
  const result = ocrRunQueue.then(run, run);
  ocrRunQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function recognizeDateFromImageBuffer(
  imageBuffer: Buffer,
): Promise<RecognizedDateImage> {
  return withOcrLock(() => recognizeDateFromImageBufferUnlocked(imageBuffer));
}

async function runOcrPipeline(
  worker: Worker,
  imageBuffer: Buffer,
  labelPrefix: string,
  attempts: OcrAttemptResult[],
): Promise<void> {
  const threshold = config.ocrConfidenceThreshold;

  const isSatisfied = (attempt: OcrAttemptResult): boolean => {
    const { extractedDate, confidence } = attemptDateConfidence(attempt);
    return extractedDate !== null && confidence >= threshold;
  };

  const runAttempt = async (
    label: string,
    buffer: Buffer,
    pageSegMode = '6',
  ): Promise<OcrAttemptResult> => {
    // PSM is a worker parameter in tesseract.js v5 (not a recognize option);
    // '6' (single block) is the worker default, kept for the raw attempt.
    await worker.setParameters({
      tessedit_pageseg_mode: pageSegMode as Parameters<Worker['setParameters']>[0]['tessedit_pageseg_mode'],
    });
    const result = await worker.recognize(buffer);
    const attempt: OcrAttemptResult = {
      label,
      text: result.data.text || '',
      confidence: Math.max(0, Math.min(1, (result.data.confidence || 0) / 100)),
      words: (result.data.words || []).map((w) => ({
        text: w.text,
        confidence: Math.max(0, Math.min(1, (w.confidence || 0) / 100)),
      })),
    };
    attempts.push(attempt);
    return attempt;
  };

  // 1. Raw image, default segmentation (previous behaviour).
  const rawAttempt = await runAttempt(`${labelPrefix}original`, imageBuffer);
  if (!isSatisfied(rawAttempt)) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sharp = ((await import('sharp')) as any).default;
      const base = (pipeline: any) =>
        pipeline.grayscale().normalize().resize({ width: 1600 });

      const variants: Array<{ label: string; build: () => Promise<Buffer>; psm?: string }> = [
        {
          label: `${labelPrefix}gray-upscale-psm11`,
          build: async () => base(sharp(imageBuffer)).sharpen().png().toBuffer(),
          psm: '11',
        },
        // Threshold 160 suits light packaging (white bottle); rotation
        // compensates tilted stamps. Order follows measured samples.
        ...[20, 10, -10, 0].map((angle) => ({
          label: `${labelPrefix}th160-rot${angle}-psm11`,
          build: async () =>
            base(sharp(imageBuffer).rotate(angle, { background: '#ffffff' }))
              .blur(1.2)
              .threshold(160)
              .png()
              .toBuffer(),
          psm: '11',
        })),
        // Threshold 100 suits dark surfaces (metal can lid), where 160
        // would turn the whole background black and erase the text.
        {
          label: `${labelPrefix}th100-psm11`,
          build: async () =>
            base(sharp(imageBuffer)).blur(1.2).threshold(100).png().toBuffer(),
          psm: '11',
        },
        {
          // Same dark-surface threshold in block mode: recovers the full
          // stamped line ("P:05/06/25 BB:04/09/26") as manual-review evidence.
          label: `${labelPrefix}th100-psm6`,
          build: async () =>
            base(sharp(imageBuffer)).blur(1.2).threshold(100).png().toBuffer(),
          psm: '6',
        },
      ];

      for (const variant of variants) {
        const attempt = await runAttempt(variant.label, await variant.build(), variant.psm);
        if (isSatisfied(attempt)) break;
      }
    } catch (err: any) {
      logger.warn(
        `[MS4-OCR] Prétraitement d'image indisponible, OCR brut conservé : ${err?.message || err}`,
      );
    }
  }

}

async function recognizeDateFromImageBufferUnlocked(
  imageBuffer: Buffer,
): Promise<RecognizedDateImage> {
  const attempts: OcrAttemptResult[] = [];
  const worker = await getOcrWorker();
  await runOcrPipeline(worker, imageBuffer, '', attempts);

  // Arabic fallback: only when the Latin pipeline found no date at all
  // (Arabic-only stamps). Latin results are never put at risk by ara data.
  if (!selectBestOcrAttempt(attempts)?.extractedDate) {
    try {
      const arabicWorker = await getArabicOcrWorker();
      await runOcrPipeline(arabicWorker, imageBuffer, 'ara-', attempts);
    } catch (err: any) {
      logger.warn(
        `[MS4-OCR] Worker arabe indisponible, revue manuelle conservée : ${err?.message || err}`,
      );
    }
  }

  const best = selectBestOcrAttempt(attempts);
  return {
    rawOcrText: best?.text || '',
    confidence: best?.confidence ?? 0,
    extractedDate: best?.extractedDate ?? null,
    attempts: attempts.map((a) => {
      const { extractedDate, confidence } = attemptDateConfidence(a);
      return { label: a.label, text: a.text, confidence, extractedDate };
    }),
  };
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
      const recognized = await recognizeDateFromImageBuffer(imageBuffer);
      const rawOcrText = recognized.rawOcrText;
      const confidence = recognized.confidence;
      const extractedDate = recognized.extractedDate;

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
