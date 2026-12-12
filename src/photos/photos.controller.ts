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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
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
  @ApiOperation({
    summary:
      'Create a photo edit record after uploading original & thumbnail to Cloudinary',
  })
  @ApiCreatedResponse({ type: PhotoEditResponseDto })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePhotoDto,
  ): Promise<PhotoEditResponseDto> {
    return this.photosService.create(user.id, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Update film simulation params, recipe, displayName, or thumbnail (auto-deletes old thumbnail)',
  })
  @ApiOkResponse({ type: PhotoEditResponseDto })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePhotoDto,
  ): Promise<PhotoEditResponseDto> {
    return this.photosService.update(user.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'Delete a single photo edit from DB, reclaim quota, and remove Cloudinary assets',
  })
  @ApiOkResponse({ description: 'Photo edit deleted' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.photosService.remove(user.id, id);
  }

  @Delete()
  @ApiOperation({
    summary:
      'Delete the entire photo library of the current user, reset quota, and remove all Cloudinary assets',
  })
  @ApiOkResponse({ description: 'Photo library cleared' })
  async removeAll(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ deletedCount: number }> {
    return this.photosService.removeAll(user.id);
  }
}
