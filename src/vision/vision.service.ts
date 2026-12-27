import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  InpaintOptionsDto,
  VisionInpaintResponseDto,
  VisionWarmupResponseDto,
} from './dto/subject-mask.dto';

export interface UploadedVisionImage {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

type RateBucket = 'inpaintWarmup' | 'inpaint';

const RATE_LIMITS: Record<RateBucket, { max: number; windowMs: number }> = {
  inpaintWarmup: { max: 12, windowMs: 60_000 },
  inpaint: { max: 15, windowMs: 60_000 },
};

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_RATE_KEYS = 5_000;

function detectAllowedImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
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
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

@Injectable()
export class VisionService {
  private readonly logger = new Logger(VisionService.name);
  private readonly rateHits = new Map<string, number[]>();

  constructor(private readonly configService: ConfigService) {}

  private getFluxFillConfig(): {
    baseUrl: string;
    secret: string;
    timeoutMs: number;
  } {
    const baseUrl =
      this.configService.get<string>('vision.fluxFillBaseUrl')?.trim() || '';
    const secret =
      this.configService.get<string>('vision.modalInternalSecret')?.trim() ||
      '';
    const timeoutMs =
      this.configService.get<number>('vision.fluxFillTimeoutMs') ?? 180_000;
    if (!baseUrl) {
      throw new ServiceUnavailableException(
        'Chế độ tái tạo AI (FLUX.1 Fill) chưa được cấu hình (MODAL_FLUX_FILL_BASE_URL).',
      );
    }
    return {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      secret,
      timeoutMs: Math.max(10_000, timeoutMs),
    };
  }

  private buildHeaders(secret: string): Record<string, string> {
    const headers: Record<string, string> = {};
    if (secret) {
      headers['Authorization'] = `Bearer ${secret}`;
    }
    return headers;
  }

  private enforceRateLimit(bucket: RateBucket, clientIp: string): void {
    const now = Date.now();
    const { max, windowMs } = RATE_LIMITS[bucket];
    const key = `${bucket}:${clientIp || 'unknown'}`;

    if (this.rateHits.size > MAX_RATE_KEYS) {
      for (const [entryKey, timestamps] of this.rateHits.entries()) {
        const fresh = timestamps.filter((t) => now - t < windowMs);
        if (fresh.length === 0) {
          this.rateHits.delete(entryKey);
        } else {
          this.rateHits.set(entryKey, fresh);
        }
      }
    }

    const existing = this.rateHits.get(key) ?? [];
    const recent = existing.filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      throw new HttpException(
        'Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.rateHits.set(key, recent);
  }

  private parseInpaintOptions(rawOptions?: string): InpaintOptionsDto {
    if (!rawOptions || !rawOptions.trim()) {
      return {};
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawOptions);
    } catch {
      throw new BadRequestException('Tùy chọn xóa vật thể không hợp lệ.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestException('Tùy chọn xóa vật thể không hợp lệ.');
    }
    const dto = plainToInstance(InpaintOptionsDto, parsed);
    const errors = validateSync(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length > 0) {
      throw new BadRequestException('Tùy chọn xóa vật thể không hợp lệ.');
    }
    return dto;
  }

  private mapUpstreamError(err: unknown, context: string): never {
    if (err instanceof HttpException) {
      throw err;
    }
    if (
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError')
    ) {
      this.logger.warn({ context, reason: 'upstream_timeout' });
      throw new GatewayTimeoutException(
        'Dịch vụ AI phản hồi quá lâu, vui lòng thử lại.',
      );
    }
    this.logger.error({
      context,
      reason: 'upstream_fetch_failed',
      error: err instanceof Error ? err.message : String(err),
    });
    throw new BadGatewayException(
      'Không thể kết nối tới dịch vụ xóa vật thể AI.',
    );
  }

  private async throwForBadResponse(
    res: Response,
    context: string,
  ): Promise<never> {
    const bodyText = await res.text().catch(() => '');
    this.logger.warn({
      context,
      status: res.status,
      detail: bodyText.slice(0, 300),
    });
    if (res.status === 400) {
      throw new BadRequestException('Ảnh hoặc dữ liệu gửi lên không hợp lệ.');
    }
    throw new BadGatewayException(
      'Dịch vụ xóa vật thể AI gặp lỗi tạm thời, vui lòng thử lại.',
    );
  }

  async warmupFluxFill(clientIp: string): Promise<VisionWarmupResponseDto> {
    this.enforceRateLimit('inpaintWarmup', clientIp);
    const { baseUrl, secret, timeoutMs } = this.getFluxFillConfig();
    try {
      const res = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers: this.buildHeaders(secret),
        signal: AbortSignal.timeout(Math.min(timeoutMs, 90_000)),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, 'flux_fill_warmup');
      }
      return { ok: true, status: 'ok' };
    } catch (err) {
      this.mapUpstreamError(err, 'flux_fill_warmup');
    }
  }

  async inpaintObject(
    imageFile: UploadedVisionImage | undefined,
    maskFile: UploadedVisionImage | undefined,
    rawOptions: string | undefined,
    clientIp: string,
  ): Promise<VisionInpaintResponseDto> {
    this.enforceRateLimit('inpaint', clientIp);

    if (!imageFile || !imageFile.buffer || imageFile.buffer.length === 0) {
      throw new BadRequestException('Vui lòng gửi kèm file ảnh cần xử lý.');
    }
    if (!maskFile || !maskFile.buffer || maskFile.buffer.length === 0) {
      throw new BadRequestException('Vui lòng gửi kèm mask vùng cần xóa.');
    }
    if (
      imageFile.buffer.length > MAX_UPLOAD_BYTES ||
      maskFile.buffer.length > MAX_UPLOAD_BYTES
    ) {
      throw new BadRequestException('Ảnh hoặc mask vượt quá dung lượng 4 MB.');
    }

    const imageMime = detectAllowedImageMime(imageFile.buffer);
    if (!imageMime) {
      throw new BadRequestException(
        'Chỉ hỗ trợ định dạng ảnh JPEG, PNG hoặc WebP.',
      );
    }
    const maskMime = detectAllowedImageMime(maskFile.buffer);
    if (maskMime !== 'image/png') {
      throw new BadRequestException('Mask vùng xóa phải là file PNG hợp lệ.');
    }

    const validatedOptions = this.parseInpaintOptions(rawOptions);
    const { baseUrl, secret, timeoutMs } = this.getFluxFillConfig();

    const imgExt =
      imageMime === 'image/png'
        ? 'png'
        : imageMime === 'image/webp'
          ? 'webp'
          : 'jpg';
    const formData = new FormData();
    formData.append(
      'image',
      new Blob([new Uint8Array(imageFile.buffer)], { type: imageMime }),
      `source.${imgExt}`,
    );
    formData.append(
      'mask',
      new Blob([new Uint8Array(maskFile.buffer)], { type: 'image/png' }),
      'mask.png',
    );
    const upstreamOptions: Record<string, unknown> = {};
    if (validatedOptions.dilatePx !== undefined) {
      upstreamOptions.dilatePx = validatedOptions.dilatePx;
    }
    if (validatedOptions.featherPx !== undefined) {
      upstreamOptions.featherPx = validatedOptions.featherPx;
    }
    if (validatedOptions.prompt !== undefined) {
      upstreamOptions.prompt = validatedOptions.prompt;
    }
    if (Object.keys(upstreamOptions).length > 0) {
      formData.append('options', JSON.stringify(upstreamOptions));
    }

    try {
      const res = await fetch(`${baseUrl}/inpaint`, {
        method: 'POST',
        headers: this.buildHeaders(secret),
        body: formData,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, 'flux_fill_inpaint');
      }
      return (await res.json()) as VisionInpaintResponseDto;
    } catch (err) {
      this.mapUpstreamError(err, 'flux_fill_inpaint');
    }
  }
}
