import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  DecodeSubjectMaskDto,
  EncodeSubjectMaskOptionsDto,
  InpaintOptionsDto,
  VisionDecodeResponseDto,
  VisionEncodeResponseDto,
  VisionInpaintResponseDto,
  VisionWarmupResponseDto,
} from './dto/subject-mask.dto';

export interface UploadedVisionImage {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

type RateBucket = 'warmup' | 'inpaintWarmup' | 'encode' | 'decode' | 'inpaint';

const RATE_LIMITS: Record<RateBucket, { max: number; windowMs: number }> = {
  warmup: { max: 12, windowMs: 60_000 },
  inpaintWarmup: { max: 12, windowMs: 60_000 },
  encode: { max: 25, windowMs: 60_000 },
  decode: { max: 90, windowMs: 60_000 },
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

  private getModalConfig(): {
    baseUrl: string;
    secret: string;
    timeoutMs: number;
  } {
    const baseUrl =
      this.configService.get<string>('vision.modalBaseUrl')?.trim() || '';
    const secret =
      this.configService.get<string>('vision.modalInternalSecret')?.trim() ||
      '';
    const timeoutMs =
      this.configService.get<number>('vision.timeoutMs') ?? 60_000;
    if (!baseUrl) {
      throw new ServiceUnavailableException(
        'Dịch vụ tách chủ thể AI chưa được cấu hình (MODAL_VISION_BASE_URL).',
      );
    }
    return {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      secret,
      timeoutMs: Math.max(5_000, timeoutMs),
    };
  }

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

  private buildHeaders(
    secret: string,
    includeJson = false,
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    if (secret) {
      headers['Authorization'] = `Bearer ${secret}`;
    }
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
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

  private parseEncodeOptions(rawOptions?: string): EncodeSubjectMaskOptionsDto {
    if (!rawOptions || !rawOptions.trim()) {
      return {};
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawOptions);
    } catch {
      throw new BadRequestException('Tùy chọn phân tích ảnh không hợp lệ.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestException('Tùy chọn phân tích ảnh không hợp lệ.');
    }
    const dto = plainToInstance(EncodeSubjectMaskOptionsDto, parsed);
    const errors = validateSync(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length > 0) {
      throw new BadRequestException('Tùy chọn phân tích ảnh không hợp lệ.');
    }
    return dto;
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
      'Không thể kết nối tới dịch vụ tách chủ thể AI.',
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
    if (res.status === 404) {
      throw new NotFoundException('EMBEDDING_EXPIRED');
    }
    if (res.status === 400) {
      throw new BadRequestException('Ảnh hoặc dữ liệu gửi lên không hợp lệ.');
    }
    throw new BadGatewayException(
      'Dịch vụ tách chủ thể AI gặp lỗi tạm thời, vui lòng thử lại.',
    );
  }

  async warmup(clientIp: string): Promise<VisionWarmupResponseDto> {
    this.enforceRateLimit('warmup', clientIp);
    const { baseUrl, secret, timeoutMs } = this.getModalConfig();
    try {
      const res = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers: this.buildHeaders(secret),
        signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, 'vision_warmup');
      }
      return { ok: true, status: 'ok' };
    } catch (err) {
      this.mapUpstreamError(err, 'vision_warmup');
    }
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

  async encodeSubjectMask(
    file: UploadedVisionImage | undefined,
    rawOptions: string | undefined,
    clientIp: string,
  ): Promise<VisionEncodeResponseDto> {
    this.enforceRateLimit('encode', clientIp);
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Vui lòng gửi kèm file ảnh cần tách.');
    }
    if (file.buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('Ảnh phân tích vượt quá dung lượng 4 MB.');
    }
    const detectedMime = detectAllowedImageMime(file.buffer);
    if (!detectedMime) {
      throw new BadRequestException(
        'Chỉ hỗ trợ định dạng ảnh JPEG, PNG hoặc WebP.',
      );
    }

    const validatedOptions = this.parseEncodeOptions(rawOptions);
    const { baseUrl, secret, timeoutMs } = this.getModalConfig();

    const formData = new FormData();
    const bytes = new Uint8Array(file.buffer);
    const ext =
      detectedMime === 'image/png'
        ? 'png'
        : detectedMime === 'image/webp'
          ? 'webp'
          : 'jpg';
    formData.append(
      'file',
      new Blob([bytes], { type: detectedMime }),
      `subject.${ext}`,
    );
    if (Object.keys(validatedOptions).length > 0) {
      formData.append('options', JSON.stringify(validatedOptions));
    }

    try {
      const res = await fetch(`${baseUrl}/subject-mask/encode`, {
        method: 'POST',
        headers: this.buildHeaders(secret),
        body: formData,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, 'vision_encode');
      }
      return (await res.json()) as VisionEncodeResponseDto;
    } catch (err) {
      this.mapUpstreamError(err, 'vision_encode');
    }
  }

  async decodeSubjectMask(
    dto: DecodeSubjectMaskDto,
    clientIp: string,
  ): Promise<VisionDecodeResponseDto> {
    this.enforceRateLimit('decode', clientIp);
    const { baseUrl, secret, timeoutMs } = this.getModalConfig();

    try {
      const res = await fetch(`${baseUrl}/subject-mask/decode`, {
        method: 'POST',
        headers: this.buildHeaders(secret, true),
        body: JSON.stringify(dto),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, 'vision_decode');
      }
      return (await res.json()) as VisionDecodeResponseDto;
    } catch (err) {
      this.mapUpstreamError(err, 'vision_decode');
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
    const isGenerative = validatedOptions.mode === 'generative';
    const { baseUrl, secret, timeoutMs } = isGenerative
      ? this.getFluxFillConfig()
      : this.getModalConfig();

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
    if (isGenerative && validatedOptions.prompt !== undefined) {
      upstreamOptions.prompt = validatedOptions.prompt;
    }
    if (Object.keys(upstreamOptions).length > 0) {
      formData.append('options', JSON.stringify(upstreamOptions));
    }

    const upstreamContext = isGenerative
      ? 'flux_fill_inpaint'
      : 'vision_inpaint';
    try {
      const res = await fetch(`${baseUrl}/inpaint`, {
        method: 'POST',
        headers: this.buildHeaders(secret),
        body: formData,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        await this.throwForBadResponse(res, upstreamContext);
      }
      return (await res.json()) as VisionInpaintResponseDto;
    } catch (err) {
      this.mapUpstreamError(err, upstreamContext);
    }
  }
}
