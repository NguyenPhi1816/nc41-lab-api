import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  GOOGLE_ACCESS_TOKEN_HEADER,
  GoogleAccessToken,
} from '../common/decorators/google-token.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  ImportDriveFileDto,
  ImportDriveFileResponseDto,
} from './dto/import-drive-file.dto';
import {
  DriveFoldersResponseDto,
  DriveQuotaResponseDto,
  UploadSessionDto,
  UploadSessionResponseDto,
} from './dto/upload-session.dto';
import { GoogleDriveTokenService } from './google-drive-token.service';
import { MediaService } from './media.service';

@ApiTags('Media (Google Drive)')
@ApiBearerAuth('access-token')
@ApiHeader({
  name: GOOGLE_ACCESS_TOKEN_HEADER,
  required: false,
  description:
    'Optional Google OAuth access token with drive.file scope. When omitted, the backend automatically uses the user encrypted Google refresh token.',
})
@UseGuards(JwtAuthGuard)
@Controller('media')
export class MediaController {
  private readonly logger = new Logger(MediaController.name);

  constructor(
    private readonly mediaService: MediaService,
    private readonly googleDriveTokenService: GoogleDriveTokenService,
  ) {}

  @Post('drive/ensure-folders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Ensure NC41 Lab/originals and NC41 Lab/thumbnails folders exist in the user Google Drive',
  })
  @ApiOkResponse({ type: DriveFoldersResponseDto })
  async ensureFolders(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<DriveFoldersResponseDto> {
    const token = await this.googleDriveTokenService.resolveAccessToken(
      user.id,
      googleAccessToken,
    );
    return this.mediaService.ensureUserFolders(user.id, token);
  }

  @Get('drive/quota')
  @ApiOperation({
    summary: 'Fetch live Google Drive storage quota and NC41 Lab usage',
  })
  @ApiOkResponse({ type: DriveQuotaResponseDto })
  async getQuota(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<DriveQuotaResponseDto> {
    const token = await this.googleDriveTokenService.resolveAccessToken(
      user.id,
      googleAccessToken,
    );
    return this.mediaService.getDriveQuota(user.id, token);
  }

  @Post('upload-session')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Create a Google Drive Resumable Upload session URL for direct client-to-Drive upload',
  })
  @ApiOkResponse({ type: UploadSessionResponseDto })
  async createUploadSession(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UploadSessionDto,
    @Req() req: Request,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<UploadSessionResponseDto> {
    const token = await this.googleDriveTokenService.resolveAccessToken(
      user.id,
      googleAccessToken,
    );
    return this.mediaService.createUploadSession(
      user.id,
      token,
      dto,
      req.headers.origin,
    );
  }

  @Post('drive/import')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Copy an existing image or RAW file selected via Google Picker into NC41 Lab/originals on the user Google Drive',
  })
  @ApiOkResponse({ type: ImportDriveFileResponseDto })
  async importDriveFile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ImportDriveFileDto,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<ImportDriveFileResponseDto> {
    const token = await this.googleDriveTokenService.resolveAccessToken(
      user.id,
      googleAccessToken,
    );
    return this.mediaService.importDriveFile(user.id, token, dto);
  }

  @Get('drive/files/:fileId')
  @ApiOperation({
    summary:
      'Stream a private NC41 Lab photo or thumbnail owned by the user from Google Drive',
  })
  async downloadFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Res() res: Response,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<void> {
    const token = await this.googleDriveTokenService.resolveAccessToken(
      user.id,
      googleAccessToken,
    );

    let file: Awaited<ReturnType<MediaService['downloadOwnedDriveFile']>>;
    try {
      file = await this.mediaService.downloadOwnedDriveFile(
        user.id,
        fileId,
        token,
      );
    } catch (error) {
      if (
        error instanceof UnauthorizedException &&
        this.googleDriveTokenService.isOfflineDriveConfigured()
      ) {
        this.googleDriveTokenService.evictCachedAccessToken(user.id);
        const fresh =
          await this.googleDriveTokenService.getFreshDriveAccessToken(user.id);
        file = await this.mediaService.downloadOwnedDriveFile(
          user.id,
          fileId,
          fresh.accessToken,
        );
      } else {
        throw error;
      }
    }

    const asciiFileName =
      file.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '') ||
      'photo';
    const encodedFileName = encodeURIComponent(file.fileName);

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${asciiFileName}"; filename*=UTF-8''${encodedFileName}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (file.contentLength) {
      res.setHeader('Content-Length', file.contentLength);
    }

    let bytesSent = 0;
    this.logger.log(
      `[drive_file_stream] start fileId=${fileId} mime=${file.mimeType} contentLength=${file.contentLength ?? 'none'} fileName=${file.fileName}`,
    );

    file.stream.on('data', (chunk: Buffer) => {
      bytesSent += chunk.length;
    });

    file.stream.on('end', () => {
      this.logger.log(
        `[drive_file_stream] end fileId=${fileId} bytesSent=${bytesSent}`,
      );
    });

    file.stream.on('error', (streamErr) => {
      this.logger.warn(
        `[drive_file_stream] error fileId=${fileId} bytesSent=${bytesSent} err=${streamErr instanceof Error ? streamErr.message : String(streamErr)}`,
      );
      if (!res.headersSent) {
        res.status(502).json({
          statusCode: 502,
          message: 'Error streaming file from Google Drive',
        });
      } else if (!res.destroyed) {
        res.destroy(streamErr);
      }
    });

    res.on('close', () => {
      this.logger.log(
        `[drive_file_stream] res_close fileId=${fileId} bytesSent=${bytesSent} writableEnded=${res.writableEnded}`,
      );
      if (!file.stream.destroyed) {
        file.stream.destroy();
      }
    });

    file.stream.pipe(res);
  }
}
