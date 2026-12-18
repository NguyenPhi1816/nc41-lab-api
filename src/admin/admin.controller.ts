import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { CommunityRecipe } from '@prisma/client';
import type { Request } from 'express';
import {
  type AdminCommunityRecipesResponse,
  CommunityRecipesService,
} from '../community-recipes/community-recipes.service';
import { AdminService, type AdminLoginResponse } from './admin.service';
import {
  AdminCreateCommunityRecipeDto,
  AdminQueryCommunityRecipesDto,
  AdminUpdateCommunityRecipeDto,
} from './dto/admin-community-recipe.dto';
import { AdminLoginDto } from './dto/admin-login.dto';
import {
  AdminAuthGuard,
  type AdminJwtPayload,
} from './guards/admin-auth.guard';

interface UploadedPreviewFile {
  buffer?: Buffer;
  mimetype?: string;
  originalname?: string;
  size?: number;
}

@ApiTags('Admin')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly communityRecipesService: CommunityRecipesService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate as NC41 Lab administrator' })
  @ApiOkResponse({ description: 'Admin JWT access token issued' })
  async login(@Body() dto: AdminLoginDto): Promise<AdminLoginResponse> {
    return this.adminService.login(dto.username, dto.password);
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @ApiOperation({ summary: 'Verify current administrator session' })
  @ApiOkResponse({ description: 'Current admin identity' })
  me(@Req() req: Request & { admin?: AdminJwtPayload }): {
    username: string;
    role: 'admin';
  } {
    return {
      username: req.admin?.username ?? 'admin',
      role: 'admin',
    };
  }

  @Get('community-recipes')
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @ApiOperation({
    summary:
      'List and filter all community recipes (including pending/archived) with catalog stats',
  })
  @ApiOkResponse({
    description: 'Paginated community recipes and admin statistics',
  })
  async listCommunityRecipes(
    @Query() query: AdminQueryCommunityRecipesDto,
  ): Promise<AdminCommunityRecipesResponse> {
    return this.communityRecipesService.findAllForAdmin(query);
  }

  @Post('community-recipes')
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @ApiOperation({ summary: 'Create a community recipe as administrator' })
  @ApiCreatedResponse({ description: 'Community recipe created' })
  async createCommunityRecipe(
    @Body() dto: AdminCreateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    return this.communityRecipesService.createAsAdmin(dto);
  }

  @Patch('community-recipes/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @ApiOperation({ summary: 'Update any community recipe as administrator' })
  @ApiParam({ name: 'id', description: 'Community recipe UUID' })
  @ApiOkResponse({ description: 'Community recipe updated' })
  async updateCommunityRecipe(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminUpdateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    return this.communityRecipesService.updateAsAdmin(id, dto);
  }

  @Post('community-recipes/:id/preview')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'thumb', maxCount: 1 },
      ],
      {
        limits: { fileSize: 12 * 1024 * 1024 },
      },
    ),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Full-size rendered preview image',
        },
        thumb: {
          type: 'string',
          format: 'binary',
          description: 'Optional lightweight list thumbnail image',
        },
      },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary:
      'Upload fullsize preview image (and optional list thumbnail) for a community recipe into public/community-previews',
  })
  @ApiParam({ name: 'id', description: 'Community recipe UUID' })
  @ApiOkResponse({ description: 'Preview images saved and URLs updated' })
  async uploadCommunityRecipePreview(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles()
    files:
      | {
          file?: UploadedPreviewFile[];
          thumb?: UploadedPreviewFile[];
        }
      | undefined,
  ): Promise<{
    id: string;
    previewImageUrl: string;
    previewThumbUrl: string | null;
  }> {
    const fullFile = files?.file?.[0];
    if (!fullFile?.buffer || fullFile.buffer.length === 0) {
      throw new BadRequestException('Preview image file is required');
    }
    const thumbFile = files?.thumb?.[0];
    return this.communityRecipesService.savePreviewImageAsAdmin(
      id,
      fullFile.buffer,
      thumbFile?.buffer && thumbFile.buffer.length > 0
        ? thumbFile.buffer
        : undefined,
    );
  }

  @Delete('community-recipes/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AdminAuthGuard)
  @ApiOperation({ summary: 'Delete any community recipe as administrator' })
  @ApiParam({ name: 'id', description: 'Community recipe UUID' })
  @ApiOkResponse({ description: 'Community recipe deleted' })
  async deleteCommunityRecipe(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.communityRecipesService.removeAsAdmin(id);
  }
}
