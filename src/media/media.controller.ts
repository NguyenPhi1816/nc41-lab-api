import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  UploadSignatureDto,
  UploadSignatureResponseDto,
} from './dto/upload-signature.dto';
import { MediaService } from './media.service';

@ApiTags('Media')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('upload-signature')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Generate a signed Cloudinary direct upload payload after checking storage quota',
  })
  @ApiOkResponse({ type: UploadSignatureResponseDto })
  async createUploadSignature(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UploadSignatureDto,
  ): Promise<UploadSignatureResponseDto> {
    return this.mediaService.createUploadSignature(user.id, dto);
  }
}
