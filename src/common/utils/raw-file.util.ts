import { BadRequestException } from '@nestjs/common';

export const ALLOWED_RAW_EXTENSIONS = new Set([
  'raf',
  'dng',
  'arw',
  'cr2',
  'cr3',
  'crw',
  'nef',
  'nrw',
  'orf',
  'rw2',
  'pef',
  'srw',
  'raw',
  '3fr',
  'iiq',
  'x3f',
  'gpr',
  'sr2',
  'srf',
  'kdc',
  'dcr',
  'mrw',
  'erf',
  'mef',
  'mos',
  'rwz',
]);

export const ALLOWED_JPEG_EXTENSIONS = new Set(['jpg', 'jpeg']);

const ALLOWED_JPEG_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']);

const REJECTED_NON_RAW_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/avif',
  'image/gif',
  'image/bmp',
  'image/tiff',
  'image/tif',
  'image/svg+xml',
]);

export function extractFileExtension(fileName?: string | null): string {
  if (!fileName) return '';
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === trimmed.length - 1) return '';
  return trimmed.slice(lastDot + 1).toLowerCase();
}

export function isSupportedRawFile(
  mimeType: string | undefined | null,
  fileNames: Array<string | undefined | null>,
): boolean {
  const normalizedMime = (mimeType ?? '').split(';')[0].trim().toLowerCase();

  const hasJpegExtension = fileNames.some((name) =>
    ALLOWED_JPEG_EXTENSIONS.has(extractFileExtension(name)),
  );
  if (hasJpegExtension) {
    return (
      normalizedMime === '' ||
      normalizedMime === 'application/octet-stream' ||
      ALLOWED_JPEG_MIMES.has(normalizedMime)
    );
  }

  if (REJECTED_NON_RAW_IMAGE_MIMES.has(normalizedMime)) {
    return false;
  }

  const hasRawExtension = fileNames.some((name) =>
    ALLOWED_RAW_EXTENSIONS.has(extractFileExtension(name)),
  );
  if (!hasRawExtension) {
    return false;
  }

  if (
    normalizedMime === '' ||
    normalizedMime === 'application/octet-stream' ||
    normalizedMime.startsWith('image/')
  ) {
    return true;
  }

  return false;
}

export function assertSupportedRawFile(
  mimeType: string | undefined | null,
  fileNames: Array<string | undefined | null>,
): void {
  if (!isSupportedRawFile(mimeType, fileNames)) {
    throw new BadRequestException(
      'Only camera RAW and JPEG files are supported (.JPG, .JPEG, .RAF, .DNG, .CR2, .CR3, .NEF, .ARW, .ORF, .RW2, ...)',
    );
  }
}
