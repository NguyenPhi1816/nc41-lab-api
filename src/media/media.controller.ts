import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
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
import { MediaService } from './media.service';

@ApiTags('Media (Google Drive)')
@ApiBearerAuth('access-token')
@ApiHeader({
  name: GOOGLE_ACCESS_TOKEN_HEADER,
  required: true,
  description:
    'Google OAuth access token with drive.file scope (also grants per-file access to photos selected via Google Picker with pickerAppId)',
})
@UseGuards(JwtAuthGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('drive/ensure-folders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Ensure NC41 Lab/originals and NC41 Lab/thumbnails folders exist in the user Google Drive',
  })
  @ApiOkResponse({ type: DriveFoldersResponseDto })
  async ensureFolders(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken() googleAccessToken: string,
  ): Promise<DriveFoldersResponseDto> {
    return this.mediaService.ensureUserFolders(user.id, googleAccessToken);
  }

  @Get('drive/quota')
  @ApiOperation({
    summary: 'Fetch live Google Drive storage quota and NC41 Lab usage',
  })
  @ApiOkResponse({ type: DriveQuotaResponseDto })
  async getQuota(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken() googleAccessToken: string,
  ): Promise<DriveQuotaResponseDto> {
    return this.mediaService.getDriveQuota(user.id, googleAccessToken);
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
    @GoogleAccessToken() googleAccessToken: string,
    @Body() dto: UploadSessionDto,
    @Req() req: Request,
  ): Promise<UploadSessionResponseDto> {
    return this.mediaService.createUploadSession(
      user.id,
      googleAccessToken,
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
    @GoogleAccessToken() googleAccessToken: string,
    @Body() dto: ImportDriveFileDto,
  ): Promise<ImportDriveFileResponseDto> {
    return this.mediaService.importDriveFile(user.id, googleAccessToken, dto);
  }

  @Get('drive/files/:fileId')
  @ApiOperation({
    summary:
      'Stream a private NC41 Lab photo or thumbnail owned by the user from Google Drive',
  })
  async downloadFile(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken() googleAccessToken: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.mediaService.downloadOwnedDriveFile(
      user.id,
      fileId,
      googleAccessToken,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${file.fileName.replace(/"/g, '')}"`,
    );
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (file.contentLength) {
      res.setHeader('Content-Length', file.contentLength);
    }

    file.stream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).json({
          statusCode: 502,
          message: 'Error streaming file from Google Drive',
        });
      } else {
        res.end();
      }
    });

    file.stream.pipe(res);
  }
}
