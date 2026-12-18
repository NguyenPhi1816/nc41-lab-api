import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CommunityRecipeSource,
  CommunityRecipeStatus,
  type CommunityRecipe,
  type CustomRecipe,
  type Prisma,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateCommunityRecipeDto } from './dto/create-community-recipe.dto';
import type { PublishCustomRecipeDto } from './dto/publish-custom-recipe.dto';
import {
  CommunityRecipeSort,
  type QueryCommunityRecipesDto,
} from './dto/query-community-recipes.dto';
import type { SaveCommunityRecipeDto } from './dto/save-community-recipe.dto';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PaginatedCommunityRecipesResponse {
  items: CommunityRecipe[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface CommunityRecipeFiltersResponse {
  total: number;
  sources: Array<{ value: CommunityRecipeSource; count: number }>;
  filmStocks: Array<{ value: string; count: number }>;
  sensors: Array<{ value: string; count: number }>;
  lightings: Array<{ value: string; count: number }>;
  tags: Array<{ value: string; count: number }>;
}

export interface SaveCommunityRecipeResponse {
  saved: boolean;
  alreadySaved: boolean;
  saveCount: number;
  communityRecipeId: string;
  customRecipe: CustomRecipe;
}

@Injectable()
export class CommunityRecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    query: QueryCommunityRecipesDto,
  ): Promise<PaginatedCommunityRecipesResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const skip = (page - 1) * limit;

    const where: Prisma.CommunityRecipeWhereInput = {
      status: CommunityRecipeStatus.PUBLISHED,
    };

    if (query.source) {
      where.source = query.source;
    }
    if (query.filmStock) {
      where.filmStock = query.filmStock;
    }
    if (query.sensor) {
      where.sensor = { equals: query.sensor, mode: 'insensitive' };
    }
    if (query.lighting) {
      where.lighting = { equals: query.lighting, mode: 'insensitive' };
    }
    if (query.tag) {
      where.tags = { has: query.tag.toLowerCase() };
    }
    if (query.featured !== undefined) {
      where.featured = query.featured;
    }
    if (query.q && query.q.length > 0) {
      const term = query.q;
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { summary: { contains: term, mode: 'insensitive' } },
        { authorName: { contains: term, mode: 'insensitive' } },
        { cameraModel: { contains: term, mode: 'insensitive' } },
        { tags: { has: term.toLowerCase() } },
      ];
    }

    const orderBy = this.buildOrderBy(query.sort ?? CommunityRecipeSort.POPULAR);

    const [items, total] = await Promise.all([
      this.prisma.communityRecipe.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.communityRecipe.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getFilters(): Promise<CommunityRecipeFiltersResponse> {
    const publishedWhere: Prisma.CommunityRecipeWhereInput = {
      status: CommunityRecipeStatus.PUBLISHED,
    };

    const [total, sourceGroups, filmStockGroups, sensorGroups, lightingGroups, tagRows] =
      await Promise.all([
        this.prisma.communityRecipe.count({ where: publishedWhere }),
        this.prisma.communityRecipe.groupBy({
          by: ['source'],
          where: publishedWhere,
          _count: { _all: true },
        }),
        this.prisma.communityRecipe.groupBy({
          by: ['filmStock'],
          where: publishedWhere,
          _count: { _all: true },
        }),
        this.prisma.communityRecipe.groupBy({
          by: ['sensor'],
          where: { ...publishedWhere, sensor: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.communityRecipe.groupBy({
          by: ['lighting'],
          where: { ...publishedWhere, lighting: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.communityRecipe.findMany({
          where: publishedWhere,
          select: { tags: true },
        }),
      ]);

    const tagCounts = new Map<string, number>();
    for (const row of tagRows) {
      for (const tag of row.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }

    return {
      total,
      sources: sourceGroups
        .map((g) => ({ value: g.source, count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      filmStocks: filmStockGroups
        .map((g) => ({ value: g.filmStock, count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      sensors: sensorGroups
        .filter((g): g is typeof g & { sensor: string } => g.sensor !== null)
        .map((g) => ({ value: g.sensor, count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      lightings: lightingGroups
        .filter((g): g is typeof g & { lighting: string } => g.lighting !== null)
        .map((g) => ({ value: g.lighting, count: g._count._all }))
        .sort((a, b) => b.count - a.count),
      tags: [...tagCounts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 25),
    };
  }

  async findOne(idOrSlug: string): Promise<CommunityRecipe> {
    const clean = idOrSlug.trim();
    const isUuid = UUID_REGEX.test(clean);

    const recipe = await this.prisma.communityRecipe.findFirst({
      where: {
        status: CommunityRecipeStatus.PUBLISHED,
        ...(isUuid ? { id: clean } : { slug: clean }),
      },
    });

    if (!recipe) {
      throw new NotFoundException('Community recipe not found');
    }

    return recipe;
  }

  async listSavedIds(userId: string): Promise<{ communityRecipeIds: string[] }> {
    const saves = await this.prisma.communityRecipeSave.findMany({
      where: { userId },
      select: { communityRecipeId: true },
      orderBy: { createdAt: 'desc' },
    });

    return {
      communityRecipeIds: saves.map((s) => s.communityRecipeId),
    };
  }

  async saveToCustomRecipes(
    userId: string,
    idOrSlug: string,
    dto: SaveCommunityRecipeDto,
  ): Promise<SaveCommunityRecipeResponse> {
    const communityRecipe = await this.findOne(idOrSlug);

    return this.prisma.$transaction(async (tx) => {
      const existingSave = await tx.communityRecipeSave.findUnique({
        where: {
          userId_communityRecipeId: {
            userId,
            communityRecipeId: communityRecipe.id,
          },
        },
      });

      const customRecipe = await tx.customRecipe.create({
        data: {
          userId,
          sourceCommunityRecipeId: communityRecipe.id,
          name: dto.name ?? communityRecipe.name,
          filmStock: communityRecipe.filmStock,
          includeExposure: communityRecipe.includeExposure,
          exposureEv: communityRecipe.exposureEv,
          dynamicRange: communityRecipe.dynamicRange,
          highlightTone: communityRecipe.highlightTone,
          shadowTone: communityRecipe.shadowTone,
          color: communityRecipe.color,
          colorChromeEffect: communityRecipe.colorChromeEffect,
          colorChromeBlue: communityRecipe.colorChromeBlue,
          wbMode: communityRecipe.wbMode,
          wbKelvin: communityRecipe.wbKelvin,
          wbShiftRed: communityRecipe.wbShiftRed,
          wbShiftBlue: communityRecipe.wbShiftBlue,
          clarity: communityRecipe.clarity,
          sharpness: communityRecipe.sharpness,
          noiseReduction: communityRecipe.noiseReduction,
          grain: communityRecipe.grain,
          grainSize: communityRecipe.grainSize,
        },
      });

      let saveCount = communityRecipe.saveCount;
      if (!existingSave) {
        await tx.communityRecipeSave.create({
          data: {
            userId,
            communityRecipeId: communityRecipe.id,
            customRecipeId: customRecipe.id,
          },
        });
        const updated = await tx.communityRecipe.update({
          where: { id: communityRecipe.id },
          data: { saveCount: { increment: 1 } },
          select: { saveCount: true },
        });
        saveCount = updated.saveCount;
      } else {
        await tx.communityRecipeSave.update({
          where: { id: existingSave.id },
          data: { customRecipeId: customRecipe.id },
        });
      }

      return {
        saved: true,
        alreadySaved: Boolean(existingSave),
        saveCount,
        communityRecipeId: communityRecipe.id,
        customRecipe,
      };
    });
  }

  async create(
    userId: string,
    dto: CreateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    if (dto.sourceUrl) {
      this.validateSafeExternalUrl(dto.sourceUrl);
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const slug = this.generateUniqueSlug(dto.name);
    const authorName = dto.authorName ?? user.displayName;
    const summary =
      dto.summary ??
      `${dto.filmStock} community recipe shared by ${authorName}.`;

    return this.prisma.communityRecipe.create({
      data: {
        slug,
        name: dto.name,
        summary,
        source: CommunityRecipeSource.COMMUNITY,
        sourceName: 'NC41 Community',
        sourceUrl: dto.sourceUrl ?? null,
        externalKey: slug,
        authorName,
        submittedByUserId: userId,
        sensor: dto.sensor ?? null,
        cameraModel: dto.cameraModel ?? null,
        tags: this.normalizeTags(dto.tags),
        lighting: dto.lighting ?? 'All-Day',
        featured: false,
        status: CommunityRecipeStatus.PUBLISHED,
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
        sourceDynamicRangeLabel: dto.sourceDynamicRangeLabel ?? null,
        sourceWbLabel: dto.sourceWbLabel ?? null,
        sourceExposureNote: dto.sourceExposureNote ?? null,
        sourceIsoNote: dto.sourceIsoNote ?? null,
        publishedAt: new Date(),
      },
    });
  }

  async publishFromCustom(
    userId: string,
    customRecipeId: string,
    dto: PublishCustomRecipeDto,
  ): Promise<CommunityRecipe> {
    const [customRecipe, user] = await Promise.all([
      this.prisma.customRecipe.findFirst({
        where: { id: customRecipeId, userId },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true },
      }),
    ]);

    if (!customRecipe) {
      throw new NotFoundException('Custom recipe not found');
    }
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const name = dto.name ?? customRecipe.name;
    const slug = this.generateUniqueSlug(name);

    return this.prisma.communityRecipe.create({
      data: {
        slug,
        name,
        summary:
          dto.summary ??
          `${customRecipe.filmStock} recipe published from ${user.displayName}'s collection.`,
        source: CommunityRecipeSource.COMMUNITY,
        sourceName: 'NC41 Community',
        externalKey: slug,
        authorName: user.displayName,
        submittedByUserId: userId,
        sensor: dto.sensor ?? null,
        cameraModel: dto.cameraModel ?? null,
        tags: this.normalizeTags(dto.tags),
        lighting: dto.lighting ?? 'All-Day',
        featured: false,
        status: CommunityRecipeStatus.PUBLISHED,
        filmStock: customRecipe.filmStock,
        includeExposure: customRecipe.includeExposure,
        exposureEv: customRecipe.exposureEv,
        dynamicRange: customRecipe.dynamicRange,
        highlightTone: customRecipe.highlightTone,
        shadowTone: customRecipe.shadowTone,
        color: customRecipe.color,
        colorChromeEffect: customRecipe.colorChromeEffect,
        colorChromeBlue: customRecipe.colorChromeBlue,
        wbMode: customRecipe.wbMode,
        wbKelvin: customRecipe.wbKelvin,
        wbShiftRed: customRecipe.wbShiftRed,
        wbShiftBlue: customRecipe.wbShiftBlue,
        clarity: customRecipe.clarity,
        sharpness: customRecipe.sharpness,
        noiseReduction: customRecipe.noiseReduction,
        grain: customRecipe.grain,
        grainSize: customRecipe.grainSize,
        publishedAt: new Date(),
      },
    });
  }

  async removeOwn(
    userId: string,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.communityRecipe.findUnique({
      where: { id },
      select: { id: true, submittedByUserId: true },
    });

    if (!existing) {
      throw new NotFoundException('Community recipe not found');
    }
    if (existing.submittedByUserId !== userId) {
      throw new ForbiddenException(
        'You can only delete community recipes that you submitted',
      );
    }

    await this.prisma.communityRecipe.delete({ where: { id: existing.id } });
    return { deleted: true, id: existing.id };
  }

  private buildOrderBy(
    sort: CommunityRecipeSort,
  ): Prisma.CommunityRecipeOrderByWithRelationInput[] {
    switch (sort) {
      case CommunityRecipeSort.SOURCE_LIKES:
        return [
          { sourceLikesCount: 'desc' },
          { saveCount: 'desc' },
          { name: 'asc' },
        ];
      case CommunityRecipeSort.NEWEST:
        return [
          { publishedAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ];
      case CommunityRecipeSort.NAME:
        return [{ name: 'asc' }];
      case CommunityRecipeSort.POPULAR:
      default:
        return [
          { featured: 'desc' },
          { saveCount: 'desc' },
          { sourceLikesCount: 'desc' },
          { name: 'asc' },
        ];
    }
  }

  private generateUniqueSlug(name: string): string {
    const base = name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56);
    const suffix = randomBytes(4).toString('hex');
    return `community-${base || 'recipe'}-${suffix}`;
  }

  private normalizeTags(tags?: string[]): string[] {
    if (!tags || tags.length === 0) return [];
    return [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(
      0,
      8,
    );
  }

  private validateSafeExternalUrl(rawUrl: string): void {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException('Invalid sourceUrl');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BadRequestException('sourceUrl must use http or https');
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      throw new BadRequestException('sourceUrl must point to a public host');
    }
  }
}
