import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { CommunityRecipe } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  type CommunityRecipeFiltersResponse,
  CommunityRecipesService,
  type PaginatedCommunityRecipesResponse,
  type SaveCommunityRecipeResponse,
} from './community-recipes.service';
import { CreateCommunityRecipeDto } from './dto/create-community-recipe.dto';
import { PublishCustomRecipeDto } from './dto/publish-custom-recipe.dto';
import { QueryCommunityRecipesDto } from './dto/query-community-recipes.dto';
import { SaveCommunityRecipeDto } from './dto/save-community-recipe.dto';

@ApiTags('Community Recipes')
@Controller('community-recipes')
export class CommunityRecipesController {
  constructor(
    private readonly communityRecipesService: CommunityRecipesService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Browse public community film recipes aggregated from Fujifilm X Weekly, FUJISTYLE, and NC41 users',
  })
  @ApiOkResponse({
    description: 'Paginated list of published community recipes',
  })
  async findAll(
    @Query() query: QueryCommunityRecipesDto,
  ): Promise<PaginatedCommunityRecipesResponse> {
    return this.communityRecipesService.findAll(query);
  }

  @Get('filters')
  @ApiOperation({
    summary:
      'Get available filter facets and counts (sources, film stocks, sensors, lighting, popular tags)',
  })
  @ApiOkResponse({ description: 'Facet counts for community recipes catalog' })
  async getFilters(): Promise<CommunityRecipeFiltersResponse> {
    return this.communityRecipesService.getFilters();
  }

  @Get('me/saved-ids')
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'List community recipe IDs already saved by the authenticated user',
  })
  @ApiOkResponse({ description: 'List of saved community recipe UUIDs' })
  async listSavedIds(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ communityRecipeIds: string[] }> {
    return this.communityRecipesService.listSavedIds(user.id);
  }

  @Get(':idOrSlug')
  @ApiOperation({
    summary:
      'Get details of a single published community recipe by UUID or slug',
  })
  @ApiParam({
    name: 'idOrSlug',
    description: 'Community recipe UUID or unique slug',
  })
  @ApiOkResponse({ description: 'Published community recipe detail' })
  async findOne(@Param('idOrSlug') idOrSlug: string): Promise<CommunityRecipe> {
    return this.communityRecipesService.findOne(idOrSlug);
  }

  @Post()
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Submit a new film recipe directly to the community catalog',
  })
  @ApiCreatedResponse({ description: 'Community recipe published' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    return this.communityRecipesService.create(user.id, dto);
  }

  @Post('publish-from-custom/:customRecipeId')
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Publish one of your own custom recipes into the public community catalog',
  })
  @ApiCreatedResponse({ description: 'Custom recipe published to community' })
  async publishFromCustom(
    @CurrentUser() user: AuthenticatedUser,
    @Param('customRecipeId', ParseUUIDPipe) customRecipeId: string,
    @Body() dto: PublishCustomRecipeDto,
  ): Promise<CommunityRecipe> {
    return this.communityRecipesService.publishFromCustom(
      user.id,
      customRecipeId,
      dto,
    );
  }

  @Post(':idOrSlug/save')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Clone a community recipe into your personal custom recipes library',
  })
  @ApiCreatedResponse({
    description: 'Community recipe cloned into custom recipes',
  })
  async saveToCustomRecipes(
    @CurrentUser() user: AuthenticatedUser,
    @Param('idOrSlug') idOrSlug: string,
    @Body() dto: SaveCommunityRecipeDto,
  ): Promise<SaveCommunityRecipeResponse> {
    return this.communityRecipesService.saveToCustomRecipes(
      user.id,
      idOrSlug,
      dto,
    );
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Delete a community recipe that you previously submitted',
  })
  @ApiOkResponse({ description: 'Submitted community recipe deleted' })
  async removeOwn(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.communityRecipesService.removeOwn(user.id, id);
  }
}
