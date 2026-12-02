import {
  extractDateFromText,
  evaluateExpiryDate,
  normalizeTypedDate,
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

  test('normalizes ISO datetime typed expiry dates', () => {
    expect(normalizeTypedDate('2026-12-25T18:00:00.000Z')).toBe('2026-12-25');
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
});
