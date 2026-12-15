import {
  extractDateFromText,
  evaluateExpiryDate,
  fetchImageBuffer,
  normalizeTypedDate,
  selectBestOcrAttempt,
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

  test('can lid: BB expiry wins over the P: production date on the same line', () => {
    const raw = 'L 5156036640 2311 1049\nP:05/06/25 BB:04/09/26';
    expect(extractDateFromText(raw)).toBe('2026-09-04');
  });

  test('bottle stamp: BBF date wins and the time below is not read as a date', () => {
    const raw = 'BBF 17/03/2026\nB1 01:11:19';
    expect(extractDateFromText(raw)).toBe('2026-03-17');
  });

  test('expiry label after a production date on the same line wins', () => {
    expect(extractDateFromText('P:05/06/25 EXP:04/09/26')).toBe('2026-09-04');
    expect(extractDateFromText('MFG 01/01/2025 BBE 12/12/2026')).toBe('2026-12-12');
  });

  test('production-only date is not an expiry date', () => {
    expect(extractDateFromText('P:05/06/25')).toBeNull();
    expect(extractDateFromText('PROD 05/06/2025 LOT 4829')).toBeNull();
  });

  test('Algerian market formats: MM/AA stamps and "date de péremption" wording', () => {
    expect(extractDateFromText('BB 09/26')).toBe('2026-09-30');
    expect(extractDateFromText('Date de péremption : 04/09/2026')).toBe('2026-09-04');
    expect(extractDateFromText('À consommer de préférence avant fin 12/2026')).toBe('2026-12-31');
  });

  test('Arabic labels: expiry wins over production, Algerian month names, Arabic-Indic digits', () => {
    expect(extractDateFromText('تاريخ انتهاء الصلاحية: 04/09/2026')).toBe('2026-09-04');
    expect(extractDateFromText('تاريخ الإنتاج 05/06/2025 تاريخ الانتهاء 04/09/2026')).toBe('2026-09-04');
    expect(extractDateFromText('BBF 17 مارس 2026')).toBe('2026-03-17');
    expect(extractDateFromText('17 جانفي 2026')).toBe('2026-01-17');
    expect(extractDateFromText('BBF ١٧/٠٣/٢٠٢٦')).toBe('2026-03-17');
  });

  test('unlabeled date remains a fallback and OCR digit confusions are tolerated', () => {
    expect(extractDateFromText('04/09/26')).toBe('2026-09-04');
    expect(extractDateFromText('BB: O4/O9/26')).toBe('2026-09-04');
  });

  test('selectBestOcrAttempt trusts the date words over a junky high-global-confidence attempt', () => {
    const best = selectBestOcrAttempt([
      {
        label: 'original',
        text: 'shutterstock.com 2663916413\nRE SPAS',
        confidence: 0.75,
      },
      {
        label: 'th100-psm11',
        text: 'P:05/06/25 BB:04/09/26',
        confidence: 0.4,
        words: [
          { text: 'P:05/06/25', confidence: 0.9 },
          { text: 'BB:04/09/26', confidence: 0.92 },
        ],
      },
    ]);
    expect(best?.extractedDate).toBe('2026-09-04');
    expect(best?.confidence).toBeCloseTo(0.92);
    expect(best?.label).toBe('th100-psm11');
  });

  test('selectBestOcrAttempt falls back to global confidence when no attempt has a date', () => {
    const best = selectBestOcrAttempt([
      { label: 'a', text: 'rien', confidence: 0.3 },
      { label: 'b', text: 'junk', confidence: 0.6 },
    ]);
    expect(best?.extractedDate).toBeNull();
    expect(best?.label).toBe('b');
  });

  test('fetchImageBuffer blocks SSRF hosts and path traversal', async () => {
    await expect(fetchImageBuffer('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /SSRF|non autorisée/i
    );
    await expect(fetchImageBuffer('../../etc/passwd')).rejects.toThrow(/non autorisé/i);
    await expect(fetchImageBuffer('/etc/passwd')).rejects.toThrow(/absolu/i);
  });
});
