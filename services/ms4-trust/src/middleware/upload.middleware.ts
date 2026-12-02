import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { BadRequestError } from '@forsa/common';
import { config } from '../config/env';

fs.mkdirSync(config.uploadDir, { recursive: true });

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_MIMETYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/jpg',
]);

export type ValidatedImageExt = 'jpg' | 'png' | 'webp';

/**
 * Validates image magic bytes and returns a trusted canonical extension.
 */
export function detectValidatedImageExtension(
  buffer: Buffer
): ValidatedImageExt | null {
  if (!buffer || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIMETYPES.has(file.mimetype)) {
    cb(
      new BadRequestError(
        'Format de preuve non supporté (JPG, JPEG, PNG ou WEBP requis).'
      )
    );
    return;
  }
  cb(null, true);
};

// Use memoryStorage so request body & eligibility are validated BEFORE writing to disk
export const reportEvidenceUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB
  },
});

export async function persistValidatedEvidence(
  buffer: Buffer
): Promise<{ filename: string; filePath: string }> {
  const validatedExt = detectValidatedImageExtension(buffer);
  if (!validatedExt) {
    throw new BadRequestError(
      'Le contenu du fichier ne correspond pas à une image valide (JPG, PNG, WEBP).'
    );
  }

  await fs.promises.mkdir(config.uploadDir, { recursive: true });
  const filename = `report-${uuidv4()}.${validatedExt}`;
  const filePath = path.join(config.uploadDir, filename);
  await fs.promises.writeFile(filePath, buffer);
  return { filename, filePath };
}
