import { Injectable, NotFoundException } from '@nestjs/common';
import type { CustomRecipe, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateRecipeDto } from './dto/create-recipe.dto';
import type { SyncRecipesDto } from './dto/sync-recipes.dto';
import type { UpdateRecipeDto } from './dto/update-recipe.dto';

@Injectable()
export class RecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAllByUser(userId: string): Promise<CustomRecipe[]> {
    return this.prisma.customRecipe.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(userId: string, dto: CreateRecipeDto): Promise<CustomRecipe> {
    return this.prisma.customRecipe.create({
      data: {
        userId,
        ...this.mapRecipeFields(dto),
      },
    });
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateRecipeDto,
  ): Promise<CustomRecipe> {
    const existing = await this.prisma.customRecipe.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('Recipe not found');
    }

    return this.prisma.customRecipe.update({
      where: { id: existing.id },
      data: this.mapPartialRecipeFields(dto),
    });
  }

  async remove(
    userId: string,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.customRecipe.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('Recipe not found');
    }

    await this.prisma.customRecipe.delete({
      where: { id: existing.id },
    });

    return { deleted: true, id: existing.id };
  }

  async sync(
    userId: string,
    dto: SyncRecipesDto,
  ): Promise<{ syncedCount: number; recipes: CustomRecipe[] }> {
    if (dto.recipes.length === 0) {
      const recipes = await this.findAllByUser(userId);
      return { syncedCount: 0, recipes };
    }

    const syncedCount = await this.prisma.$transaction(async (tx) => {
      let count = 0;

      for (const item of dto.recipes) {
        const fields = this.mapRecipeFields(item);

        if (item.id) {
          const existingById = await tx.customRecipe.findUnique({
            where: { id: item.id },
            select: { id: true, userId: true },
          });

          if (existingById && existingById.userId === userId) {
            await tx.customRecipe.update({
              where: { id: existingById.id },
              data: fields,
            });
          } else if (!existingById) {
            await tx.customRecipe.create({
              data: {
                id: item.id,
                userId,
                ...fields,
              },
            });
          } else {
            // UUID collides with another user's record: create under a fresh UUID for this user.
            await tx.customRecipe.create({
              data: {
                userId,
                ...fields,
              },
            });
          }
        } else {
          const existingByName = await tx.customRecipe.findFirst({
            where: { userId, name: fields.name },
            select: { id: true },
          });

          if (existingByName) {
            await tx.customRecipe.update({
              where: { id: existingByName.id },
              data: fields,
            });
          } else {
            await tx.customRecipe.create({
              data: {
                userId,
                ...fields,
              },
            });
          }
        }

        count += 1;
      }

      return count;
    });

    const recipes = await this.findAllByUser(userId);
    return { syncedCount, recipes };
  }

  private mapRecipeFields(
    dto: CreateRecipeDto,
  ): Omit<Prisma.CustomRecipeUncheckedCreateInput, 'id' | 'userId'> {
    return {
      name: dto.name,
      filmStock: dto.filmStock,
      includeExposure: dto.includeExposure ?? false,
      exposureEv: dto.exposureEv ?? 0,
      dynamicRange: dto.dynamicRange,
      highlightTone: dto.highlightTone ?? 0,
      shadowTone: dto.shadowTone ?? 0,
      color: dto.color ?? 0,
      colorChromeEffect: dto.colorChromeEffect,
      colorChromeBlue: dto.colorChromeBlue,
      wbMode: dto.wbMode,
      wbKelvin: dto.wbKelvin ?? 5500,
      wbShiftRed: dto.wbShiftRed ?? 0,
      wbShiftBlue: dto.wbShiftBlue ?? 0,
      clarity: dto.clarity ?? 0,
      sharpness: dto.sharpness ?? 0,
      noiseReduction: dto.noiseReduction ?? 0,
      grain: dto.grain,
      grainSize: dto.grainSize,
    };
  }

  private mapPartialRecipeFields(
    dto: UpdateRecipeDto,
  ): Prisma.CustomRecipeUncheckedUpdateInput {
    const data: Prisma.CustomRecipeUncheckedUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.filmStock !== undefined) data.filmStock = dto.filmStock;
    if (dto.includeExposure !== undefined)
      data.includeExposure = dto.includeExposure;
    if (dto.exposureEv !== undefined) data.exposureEv = dto.exposureEv;
    if (dto.dynamicRange !== undefined) data.dynamicRange = dto.dynamicRange;
    if (dto.highlightTone !== undefined) data.highlightTone = dto.highlightTone;
    if (dto.shadowTone !== undefined) data.shadowTone = dto.shadowTone;
    if (dto.color !== undefined) data.color = dto.color;
    if (dto.colorChromeEffect !== undefined)
      data.colorChromeEffect = dto.colorChromeEffect;
    if (dto.colorChromeBlue !== undefined)
      data.colorChromeBlue = dto.colorChromeBlue;
    if (dto.wbMode !== undefined) data.wbMode = dto.wbMode;
    if (dto.wbKelvin !== undefined) data.wbKelvin = dto.wbKelvin;
    if (dto.wbShiftRed !== undefined) data.wbShiftRed = dto.wbShiftRed;
    if (dto.wbShiftBlue !== undefined) data.wbShiftBlue = dto.wbShiftBlue;
    if (dto.clarity !== undefined) data.clarity = dto.clarity;
    if (dto.sharpness !== undefined) data.sharpness = dto.sharpness;
    if (dto.noiseReduction !== undefined)
      data.noiseReduction = dto.noiseReduction;
    if (dto.grain !== undefined) data.grain = dto.grain;
    if (dto.grainSize !== undefined) data.grainSize = dto.grainSize;

    return data;
  }
}
