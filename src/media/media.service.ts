import {
  Injectable,
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { UsersService } from '../users/users.service';
import type {
  CloudinaryResourceType,
  UploadSignatureDto,
  UploadSignatureResponseDto,
} from './dto/upload-signature.dto';

export interface CloudinaryAssetRef {
  publicId: string;
  resourceType: CloudinaryResourceType;
}

const CLOUDINARY_BATCH_DELETE_LIMIT = 100;

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    this.cloudName =
      this.configService.get<string>('cloudinary.cloudName') ?? '';
    this.apiKey = this.configService.get<string>('cloudinary.apiKey') ?? '';
    this.apiSecret =
      this.configService.get<string>('cloudinary.apiSecret') ?? '';

    if (this.isConfigured()) {
      cloudinary.config({
        cloud_name: this.cloudName,
        api_key: this.apiKey,
        api_secret: this.apiSecret,
        secure: true,
      });
    }
  }

  async createUploadSignature(
    userId: string,
    dto: UploadSignatureDto,
  ): Promise<UploadSignatureResponseDto> {
    this.ensureConfigured();

    const user = await this.usersService.findByIdOrThrow(userId);
    const incomingBytes = BigInt(dto.fileSizeBytes);
    if (user.storageUsedBytes + incomingBytes > user.storageQuotaBytes) {
      throw new PayloadTooLargeException(
        'Storage quota exceeded. Please delete existing photos to free up space.',
      );
    }

    const subfolder = dto.purpose === 'original' ? 'originals' : 'thumbnails';
    const folder = `nc41-lab/${userId}/${subfolder}`;
    const timestamp = Math.floor(Date.now() / 1000);

    const signature = cloudinary.utils.api_sign_request(
      {
        folder,
        timestamp,
      },
      this.apiSecret,
    );

    return {
      cloudName: this.cloudName,
      apiKey: this.apiKey,
      timestamp,
      signature,
      folder,
      resourceType: dto.resourceType,
    };
  }

  async deleteAsset(
    publicId: string,
    resourceType: CloudinaryResourceType,
  ): Promise<void> {
    if (!publicId || !this.isConfigured()) {
      if (!this.isConfigured()) {
        this.logger.warn(
          'Skipping Cloudinary asset deletion because credentials are not configured',
        );
      }
      return;
    }

    try {
      const normalizedType: CloudinaryResourceType =
        resourceType === 'raw' ? 'raw' : 'image';

      const result = (await cloudinary.uploader.destroy(publicId, {
        resource_type: normalizedType,
        invalidate: true,
      })) as { result?: string };

      if (result?.result && result.result !== 'ok' && result.result !== 'not found') {
        this.logger.warn(
          `Unexpected Cloudinary destroy response for ${publicId} (${normalizedType}): ${result.result}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to delete Cloudinary asset ${publicId} (${resourceType})`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async deleteAssets(assets: CloudinaryAssetRef[]): Promise<void> {
    if (assets.length === 0 || !this.isConfigured()) {
      return;
    }

    const grouped: Record<CloudinaryResourceType, string[]> = {
      image: [],
      raw: [],
    };

    for (const asset of assets) {
      if (!asset.publicId) {
        continue;
      }
      const type: CloudinaryResourceType =
        asset.resourceType === 'raw' ? 'raw' : 'image';
      grouped[type].push(asset.publicId);
    }

    for (const resourceType of ['image', 'raw'] as const) {
      const ids = Array.from(new Set(grouped[resourceType]));
      for (let i = 0; i < ids.length; i += CLOUDINARY_BATCH_DELETE_LIMIT) {
        const chunk = ids.slice(i, i + CLOUDINARY_BATCH_DELETE_LIMIT);
        try {
          await cloudinary.api.delete_resources(chunk, {
            resource_type: resourceType,
            invalidate: true,
          });
        } catch (error) {
          this.logger.warn(
            `Batch delete_resources failed for ${resourceType} chunk, falling back to individual destroy: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          await Promise.allSettled(
            chunk.map((publicId) => this.deleteAsset(publicId, resourceType)),
          );
        }
      }
    }
  }

  private isConfigured(): boolean {
    return Boolean(this.cloudName && this.apiKey && this.apiSecret);
  }

  private ensureConfigured(): void {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Cloudinary storage is not configured on this server',
      );
    }
  }
}
