/**
 * Test manuel de l'OCR MS4 sur de vraies photos (hors suite Jest : pas de
 * réseau/traineddata requis en CI, Tesseract télécharge fra+eng au 1er run).
 *
 * Usage :
 *   npx tsx scripts/test-ocr-photos.ts <photo> [dateSaisie AAAA-MM-JJ] [<photo> [date] ...]
 *
 * Exemple (les 2 photos du marché algérien testées pendant le développement) :
 *   npx tsx scripts/test-ocr-photos.ts \
 *     ./boite.jpg 2026-09-04 \
 *     ./bouteille.jpg 2026-03-17
 *
 * Sans argument, il utilise tests/fixtures/ocr-manual/ s'ils existent.
 */
import fs from 'fs/promises';
import path from 'path';
import {
  evaluateExpiryDate,
  recognizeDateFromImageBuffer,
  terminateOcrWorker,
} from '../src/services/ocr.service';

interface Case {
  file: string;
  typedDate?: string;
}

function parseArgs(argv: string[]): Case[] {
  const cases: Case[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(argv[i]) && cases.length > 0 && !cases[cases.length - 1].typedDate) {
      cases[cases.length - 1].typedDate = argv[i];
    } else {
      cases.push({ file: argv[i] });
    }
  }
  if (cases.length > 0) return cases;
  return [
    { file: 'tests/fixtures/ocr-manual/shutterstock-2663916413.jpg', typedDate: '2026-09-04' },
    { file: 'tests/fixtures/ocr-manual/shutterstock-2756861343.jpg', typedDate: '2026-03-17' },
  ];
}

async function main() {
  const cases = parseArgs(process.argv.slice(2));
  let failures = 0;

  for (const c of cases) {
    const resolved = path.resolve(c.file);
    console.log('='.repeat(70));
    console.log(`Photo       : ${resolved}`);
    console.log(`Date saisie : ${c.typedDate ?? '(non fournie)'}`);

    const buffer = await fs.readFile(resolved);
    const recognized = await recognizeDateFromImageBuffer(buffer);

    for (const a of recognized.attempts) {
      const snippet = a.text.replace(/\s+/g, ' ').trim().slice(0, 110);
      console.log(
        `  [${a.label.padEnd(18)}] conf=${(a.confidence * 100).toFixed(0).padStart(3)}% ` +
          `date=${a.extractedDate ?? '-'} :: ${JSON.stringify(snippet)}`,
      );
    }

    console.log(`Extrait     : ${recognized.extractedDate} (confiance mot-date ${(recognized.confidence * 100).toFixed(0)}%)`);

    if (c.typedDate) {
      const outcome = evaluateExpiryDate({
        typedDate: c.typedDate,
        extractedDate: recognized.extractedDate,
        confidence: recognized.confidence,
      });
      const ok = recognized.extractedDate === c.typedDate;
      console.log(
        `Évaluation  : result=${outcome.result} status=${outcome.status}` +
          `${outcome.rejectionReason ? ` — ${outcome.rejectionReason}` : ''}`,
      );
      console.log(`Verdict     : ${ok ? 'OK ✅' : 'ÉCHEC ❌ (à vérifier manuellement si UNCERTAIN)'}`);
      if (!ok) failures++;
    }
  }

  await terminateOcrWorker();
  console.log('='.repeat(70));
  console.log(failures === 0 ? 'Tous les cas passent ✅' : `${failures} cas en échec ❌`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await terminateOcrWorker().catch(() => undefined);
  process.exit(1);
});
