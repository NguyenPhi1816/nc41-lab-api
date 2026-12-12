import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  GOOGLE_ACCESS_TOKEN_HEADER,
  GoogleAccessToken,
} from '../common/decorators/google-token.decorator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { CreatePhotoDto } from './dto/create-photo.dto';
import {
  type PaginatedPhotoEditsResponse,
  PhotoEditResponseDto,
} from './dto/photo-response.dto';
import { UpdatePhotoDto } from './dto/update-photo.dto';
import { PhotosService } from './photos.service';

@ApiTags('Photos')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('photos')
export class PhotosController {
  constructor(private readonly photosService: PhotosService) {}

  @Get()
  @ApiOperation({
    summary: 'List paginated photo edits of the current user (updatedAt desc)',
  })
  @ApiOkResponse({ description: 'Paginated photo edit list' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedPhotoEditsResponse> {
    return this.photosService.findAll(user.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single photo edit owned by the current user' })
  @ApiOkResponse({ type: PhotoEditResponseDto })
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PhotoEditResponseDto> {
    return this.photosService.findOne(user.id, id);
  }

  @Post()
  @ApiHeader({
    name: GOOGLE_ACCESS_TOKEN_HEADER,
    required: false,
    description:
      'Optional Google access token to verify uploaded Drive file ownership immediately',
  })
  @ApiOperation({
    summary:
      'Save a photo edit record after uploading original & thumbnail to the user Google Drive',
  })
  @ApiCreatedResponse({ type: PhotoEditResponseDto })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePhotoDto,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<PhotoEditResponseDto> {
    return this.photosService.create(user.id, dto, googleAccessToken);
  }

  @Patch(':id')
  @ApiHeader({
    name: GOOGLE_ACCESS_TOKEN_HEADER,
    required: false,
    description:
      'Required when replacing or removing an existing thumbnail stored in Google Drive',
  })
  @ApiOperation({
    summary:
      'Update film simulation params, recipe, displayName, or thumbnail (deletes old Drive thumbnail after explicit confirmation)',
  })
  @ApiOkResponse({ type: PhotoEditResponseDto })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePhotoDto,
    @GoogleAccessToken(false) googleAccessToken?: string,
  ): Promise<PhotoEditResponseDto> {
    return this.photosService.update(user.id, id, dto, googleAccessToken);
  }

  @Delete(':id')
  @ApiHeader({
    name: GOOGLE_ACCESS_TOKEN_HEADER,
    required: true,
    description: 'Google OAuth access token with drive.file scope',
  })
  @ApiQuery({
    name: 'confirm',
    required: true,
    type: Boolean,
    description:
      'Must be true after presenting an explicit user confirmation dialog in the UI',
  })
  @ApiOperation({
    summary:
      'Delete a single photo edit from Neon DB and remove its original & thumbnail files from Google Drive',
  })
  @ApiOkResponse({ description: 'Photo edit deleted' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @GoogleAccessToken() googleAccessToken: string,
    @Query('confirm') confirm?: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.photosService.remove(
      user.id,
      id,
      googleAccessToken,
      confirm === 'true',
    );
  }

  @Delete()
  @ApiHeader({
    name: GOOGLE_ACCESS_TOKEN_HEADER,
    required: true,
    description: 'Google OAuth access token with drive.file scope',
  })
  @ApiQuery({
    name: 'confirm',
    required: true,
    type: Boolean,
    description:
      'Must be true after presenting an explicit user confirmation dialog listing affected files',
  })
  @ApiOperation({
    summary:
      'Delete the entire NC41 Lab photo library from Neon DB and remove all associated files from Google Drive',
  })
  @ApiOkResponse({ description: 'Photo library cleared' })
  async removeAll(
    @CurrentUser() user: AuthenticatedUser,
    @GoogleAccessToken() googleAccessToken: string,
    @Query('confirm') confirm?: string,
  ): Promise<{ deletedCount: number }> {
    return this.photosService.removeAll(
      user.id,
      googleAccessToken,
      confirm === 'true',
    );
  }
}
