import {
  extractDateFromText,
  evaluateExpiryDate,
  fetchImageBuffer,
  normalizeTypedDate,
  toAlgiersDateString,
} from '../../src/services/ocr.service';

describe('MS4 OCR Date Extraction & Evaluation', () => {
  test('extracts DD/MM/YYYY prioritized by EXP/DLC keywords', () => {
    const raw = 'LOT 4829 01/01/2025\nEXP: 25/12/2026\nPRIX 450 DA';
    expect(extractDateFromText(raw)).toBe('2026-12-25');
  });

  test('extracts ISO YYYY-MM-DD and French month names', () => {
    expect(extractDateFromText('DLUO: 2026-11-30')).toBe('2026-11-30');
    expect(extractDateFromText('À consommer jusqu au 14 nov 2026')).toBe('2026-11-14');
    expect(extractDateFromText('DLC 05/2027')).toBe('2027-05-31');
  });

  test('normalizes ISO datetime typed expiry dates in Africa/Algiers timezone (UTC+1)', () => {
    // 23:30 UTC on Dec 1 is already 00:30 Dec 2 in Africa/Algiers (UTC+1)
    expect(normalizeTypedDate('2026-12-01T23:30:00.000Z')).toBe('2026-12-02');
    expect(toAlgiersDateString(new Date('2026-12-01T23:30:00.000Z'))).toBe('2026-12-02');
    expect(normalizeTypedDate('2026-12-25')).toBe('2026-12-25');
  });

  test('returns MATCH when extracted date equals typed date and confidence >= 0.70', () => {
    const outcome = evaluateExpiryDate({
      typedDate: '2026-12-25',
      extractedDate: '2026-12-25',
      confidence: 0.91,
      today: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(outcome.result).toBe('MATCH');
    expect(outcome.status).toBe('AUTO_DECIDED');
  });

  test('returns MISMATCH when dates differ with high confidence', () => {
    const outcome = evaluateExpiryDate({
      typedDate: '2026-12-25',
      extractedDate: '2026-12-10',
      confidence: 0.88,
      today: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(outcome.result).toBe('MISMATCH');
    expect(outcome.status).toBe('AUTO_DECIDED');
  });

  test('returns EXPIRED_DATE when extracted date is in the past', () => {
    const outcome = evaluateExpiryDate({
      typedDate: '2026-11-15',
      extractedDate: '2026-11-15',
      confidence: 0.95,
      today: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(outcome.result).toBe('EXPIRED_DATE');
    expect(outcome.status).toBe('AUTO_DECIDED');
  });

  test('returns UNCERTAIN (MANUAL_REVIEW) when confidence < 0.70 or date unreadable', () => {
    const lowConf = evaluateExpiryDate({
      typedDate: '2026-12-25',
      extractedDate: '2026-12-25',
      confidence: 0.55,
      today: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(lowConf.result).toBe('UNCERTAIN');
    expect(lowConf.status).toBe('MANUAL_REVIEW');

    const unreadable = evaluateExpiryDate({
      typedDate: '2026-12-25',
      extractedDate: null,
      confidence: 0.85,
      today: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(unreadable.result).toBe('UNCERTAIN');
    expect(unreadable.status).toBe('MANUAL_REVIEW');
  });

  test('fetchImageBuffer blocks SSRF hosts and path traversal', async () => {
    await expect(fetchImageBuffer('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /SSRF|non autorisée/i
    );
    await expect(fetchImageBuffer('../../etc/passwd')).rejects.toThrow(/non autorisé/i);
    await expect(fetchImageBuffer('/etc/passwd')).rejects.toThrow(/absolu/i);
  });
});
