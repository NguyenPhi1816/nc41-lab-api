import { BadRequestException } from '@nestjs/common';

const SAFE_PUBLIC_ID_REGEX = /^[a-zA-Z0-9/_-]+$/;

export function assertSafeCloudinaryPublicId(
  publicId: string,
  userId: string,
  expectedSubfolder?: 'originals' | 'thumbnails',
): void {
  const normalized = publicId.trim();
  const requiredPrefix = expectedSubfolder
    ? `nc41-lab/${userId}/${expectedSubfolder}/`
    : `nc41-lab/${userId}/`;

  if (
    !normalized.startsWith(requiredPrefix) ||
    normalized.includes('..') ||
    !SAFE_PUBLIC_ID_REGEX.test(normalized)
  ) {
    throw new BadRequestException(
      `Invalid Cloudinary publicId; expected asset inside ${requiredPrefix}`,
    );
  }
}

export function assertSafeHttpsUrl(rawUrl: string, fieldName: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException(`${fieldName} must be a valid HTTPS URL`);
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException(`${fieldName} must use the https protocol`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '169.254.169.254' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  ) {
    throw new BadRequestException(
      `${fieldName} cannot point to a private or loopback host`,
    );
  }
}
