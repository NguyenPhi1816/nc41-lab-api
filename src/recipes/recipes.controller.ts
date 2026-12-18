import {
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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { CustomRecipe } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { CreateRecipeDto } from './dto/create-recipe.dto';
import { SyncRecipesDto } from './dto/sync-recipes.dto';
import { UpdateRecipeDto } from './dto/update-recipe.dto';
import { RecipesService } from './recipes.service';

@ApiTags('Recipes')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('recipes')
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Get()
  @ApiOperation({ summary: 'List all custom film recipes of the current user' })
  @ApiOkResponse({ description: 'Custom recipes ordered newest first' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CustomRecipe[]> {
    return this.recipesService.findAllByUser(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new custom film recipe' })
  @ApiCreatedResponse({ description: 'Recipe created' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRecipeDto,
  ): Promise<CustomRecipe> {
    return this.recipesService.create(user.id, dto);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Bulk upsert local guest recipes into the authenticated account',
  })
  @ApiOkResponse({ description: 'Recipes synced successfully' })
  async sync(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SyncRecipesDto,
  ): Promise<{ syncedCount: number; recipes: CustomRecipe[] }> {
    return this.recipesService.sync(user.id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a custom film recipe owned by the user' })
  @ApiOkResponse({ description: 'Recipe updated' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecipeDto,
  ): Promise<CustomRecipe> {
    return this.recipesService.update(user.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a custom film recipe owned by the user' })
  @ApiOkResponse({ description: 'Recipe deleted' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ deleted: true; id: string }> {
    return this.recipesService.remove(user.id, id);
  }
}
