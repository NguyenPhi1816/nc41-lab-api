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
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AdminCreateCommunityRecipeDto,
  AdminQueryCommunityRecipesDto,
  AdminUpdateCommunityRecipeDto,
} from '../admin/dto/admin-community-recipe.dto';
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

export interface AdminCommunityRecipesResponse extends PaginatedCommunityRecipesResponse {
  stats: {
    total: number;
    published: number;
    pending: number;
    archived: number;
    featured: number;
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
    const where = this.buildWhere(query, CommunityRecipeStatus.PUBLISHED);
    const orderBy = this.buildOrderBy(
      query.sort ?? CommunityRecipeSort.POPULAR,
    );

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

  async findAllForAdmin(
    query: AdminQueryCommunityRecipesDto,
  ): Promise<AdminCommunityRecipesResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 24;
    const skip = (page - 1) * limit;
    const where = this.buildWhere(query, query.status);
    const orderBy = this.buildOrderBy(
      query.sort ?? CommunityRecipeSort.POPULAR,
    );

    const [
      items,
      total,
      allCount,
      publishedCount,
      pendingCount,
      archivedCount,
      featuredCount,
    ] = await Promise.all([
      this.prisma.communityRecipe.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.communityRecipe.count({ where }),
      this.prisma.communityRecipe.count(),
      this.prisma.communityRecipe.count({
        where: { status: CommunityRecipeStatus.PUBLISHED },
      }),
      this.prisma.communityRecipe.count({
        where: { status: CommunityRecipeStatus.PENDING },
      }),
      this.prisma.communityRecipe.count({
        where: { status: CommunityRecipeStatus.ARCHIVED },
      }),
      this.prisma.communityRecipe.count({ where: { featured: true } }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
      stats: {
        total: allCount,
        published: publishedCount,
        pending: pendingCount,
        archived: archivedCount,
        featured: featuredCount,
      },
    };
  }

  async getFilters(): Promise<CommunityRecipeFiltersResponse> {
    const publishedWhere: Prisma.CommunityRecipeWhereInput = {
      status: CommunityRecipeStatus.PUBLISHED,
    };

    const [
      total,
      sourceGroups,
      filmStockGroups,
      sensorGroups,
      lightingGroups,
      tagRows,
    ] = await Promise.all([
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
        .filter(
          (g): g is typeof g & { lighting: string } => g.lighting !== null,
        )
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

  async listSavedIds(
    userId: string,
  ): Promise<{ communityRecipeIds: string[] }> {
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

  async createAsAdmin(
    dto: AdminCreateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    if (dto.sourceUrl) {
      this.validateSafeExternalUrl(dto.sourceUrl);
    }

    const slug = this.generateUniqueSlug(dto.name);
    const source = dto.source ?? CommunityRecipeSource.COMMUNITY;
    const defaultSourceName =
      source === CommunityRecipeSource.FUJIXWEEKLY
        ? 'Fujifilm X Weekly'
        : source === CommunityRecipeSource.FUJISTYLE
          ? 'FUJISTYLE'
          : 'NC41 Community';
    const authorName = dto.authorName ?? 'NC41 Admin';
    const status = dto.status ?? CommunityRecipeStatus.PUBLISHED;

    return this.prisma.communityRecipe.create({
      data: {
        slug,
        name: dto.name,
        summary:
          dto.summary ??
          `${dto.filmStock} community recipe curated by ${authorName}.`,
        source,
        sourceName: dto.sourceName || defaultSourceName,
        sourceUrl: dto.sourceUrl ?? null,
        externalKey: slug,
        authorName,
        sensor: dto.sensor ?? null,
        cameraModel: dto.cameraModel ?? null,
        tags: this.normalizeTags(dto.tags),
        lighting: dto.lighting ?? 'All-Day',
        featured: dto.featured ?? false,
        status,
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
        sourceLikesCount: dto.sourceLikesCount ?? 0,
        publishedAt:
          status === CommunityRecipeStatus.PUBLISHED ? new Date() : null,
      },
    });
  }

  async updateAsAdmin(
    id: string,
    dto: AdminUpdateCommunityRecipeDto,
  ): Promise<CommunityRecipe> {
    const existing = await this.prisma.communityRecipe.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Community recipe not found');
    }

    if (dto.sourceUrl) {
      this.validateSafeExternalUrl(dto.sourceUrl);
    }

    const nextStatus = dto.status ?? existing.status;

    return this.prisma.communityRecipe.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        ...(dto.source !== undefined ? { source: dto.source } : {}),
        ...(dto.sourceName !== undefined ? { sourceName: dto.sourceName } : {}),
        ...(dto.sourceUrl !== undefined
          ? { sourceUrl: dto.sourceUrl || null }
          : {}),
        ...(dto.authorName !== undefined ? { authorName: dto.authorName } : {}),
        ...(dto.sensor !== undefined ? { sensor: dto.sensor || null } : {}),
        ...(dto.cameraModel !== undefined
          ? { cameraModel: dto.cameraModel || null }
          : {}),
        ...(dto.tags !== undefined
          ? { tags: this.normalizeTags(dto.tags) }
          : {}),
        ...(dto.lighting !== undefined
          ? { lighting: dto.lighting || null }
          : {}),
        ...(dto.featured !== undefined ? { featured: dto.featured } : {}),
        ...(dto.status !== undefined
          ? {
              status: nextStatus,
              publishedAt:
                nextStatus === CommunityRecipeStatus.PUBLISHED &&
                !existing.publishedAt
                  ? new Date()
                  : existing.publishedAt,
            }
          : {}),
        ...(dto.filmStock !== undefined ? { filmStock: dto.filmStock } : {}),
        ...(dto.includeExposure !== undefined
          ? { includeExposure: dto.includeExposure }
          : {}),
        ...(dto.exposureEv !== undefined ? { exposureEv: dto.exposureEv } : {}),
        ...(dto.dynamicRange !== undefined
          ? { dynamicRange: dto.dynamicRange }
          : {}),
        ...(dto.highlightTone !== undefined
          ? { highlightTone: dto.highlightTone }
          : {}),
        ...(dto.shadowTone !== undefined ? { shadowTone: dto.shadowTone } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.colorChromeEffect !== undefined
          ? { colorChromeEffect: dto.colorChromeEffect }
          : {}),
        ...(dto.colorChromeBlue !== undefined
          ? { colorChromeBlue: dto.colorChromeBlue }
          : {}),
        ...(dto.wbMode !== undefined ? { wbMode: dto.wbMode } : {}),
        ...(dto.wbKelvin !== undefined ? { wbKelvin: dto.wbKelvin } : {}),
        ...(dto.wbShiftRed !== undefined ? { wbShiftRed: dto.wbShiftRed } : {}),
        ...(dto.wbShiftBlue !== undefined
          ? { wbShiftBlue: dto.wbShiftBlue }
          : {}),
        ...(dto.clarity !== undefined ? { clarity: dto.clarity } : {}),
        ...(dto.sharpness !== undefined ? { sharpness: dto.sharpness } : {}),
        ...(dto.noiseReduction !== undefined
          ? { noiseReduction: dto.noiseReduction }
          : {}),
        ...(dto.grain !== undefined ? { grain: dto.grain } : {}),
        ...(dto.grainSize !== undefined ? { grainSize: dto.grainSize } : {}),
        ...(dto.sourceDynamicRangeLabel !== undefined
          ? { sourceDynamicRangeLabel: dto.sourceDynamicRangeLabel || null }
          : {}),
        ...(dto.sourceWbLabel !== undefined
          ? { sourceWbLabel: dto.sourceWbLabel || null }
          : {}),
        ...(dto.sourceExposureNote !== undefined
          ? { sourceExposureNote: dto.sourceExposureNote || null }
          : {}),
        ...(dto.sourceIsoNote !== undefined
          ? { sourceIsoNote: dto.sourceIsoNote || null }
          : {}),
        ...(dto.sourceLikesCount !== undefined
          ? { sourceLikesCount: dto.sourceLikesCount }
          : {}),
        ...(dto.previewImageUrl !== undefined
          ? { previewImageUrl: dto.previewImageUrl || null }
          : {}),
        ...(dto.previewThumbUrl !== undefined
          ? { previewThumbUrl: dto.previewThumbUrl || null }
          : {}),
      },
    });
  }

  async savePreviewImageAsAdmin(
    id: string,
    fileBuffer: Buffer,
    thumbBuffer?: Buffer,
  ): Promise<{
    id: string;
    previewImageUrl: string;
    previewThumbUrl: string | null;
  }> {
    const existing = await this.prisma.communityRecipe.findUnique({
      where: { id },
      select: { id: true, previewImageUrl: true, previewThumbUrl: true },
    });
    if (!existing) {
      throw new NotFoundException('Community recipe not found');
    }

    const ext = this.detectImageExtension(fileBuffer);
    if (!ext) {
      throw new BadRequestException(
        'Preview image must be a valid JPEG, PNG, or WebP file',
      );
    }

    let thumbExt: 'jpg' | 'png' | 'webp' | null = null;
    if (thumbBuffer && thumbBuffer.length > 0) {
      thumbExt = this.detectImageExtension(thumbBuffer);
      if (!thumbExt) {
        throw new BadRequestException(
          'Thumbnail image must be a valid JPEG, PNG, or WebP file',
        );
      }
    }

    const previewDir = resolve(process.cwd(), 'public', 'community-previews');
    await mkdir(previewDir, { recursive: true });

    const versionSuffix = randomBytes(4).toString('hex');
    const fileName = `${existing.id}-${versionSuffix}.${ext}`;
    const targetPath = join(previewDir, fileName);
    await writeFile(targetPath, fileBuffer);

    let thumbFileName: string | undefined;
    let previewThumbUrl: string | null = null;
    if (thumbBuffer && thumbExt) {
      thumbFileName = `${existing.id}-${versionSuffix}-thumb.${thumbExt}`;
      await writeFile(join(previewDir, thumbFileName), thumbBuffer);
      previewThumbUrl = `/public/community-previews/${thumbFileName}`;
    }

    const previewImageUrl = `/public/community-previews/${fileName}`;
    await this.prisma.communityRecipe.update({
      where: { id: existing.id },
      data: { previewImageUrl, previewThumbUrl },
    });

    const keepNames = new Set<string>([
      fileName,
      ...(thumbFileName ? [thumbFileName] : []),
    ]);
    await Promise.all([
      this.deleteLocalPreviewFile(existing.previewImageUrl, keepNames),
      this.deleteLocalPreviewFile(existing.previewThumbUrl, keepNames),
    ]);

    return { id: existing.id, previewImageUrl, previewThumbUrl };
  }

  async removeAsAdmin(id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.communityRecipe.findUnique({
      where: { id },
      select: { id: true, previewImageUrl: true, previewThumbUrl: true },
    });

    if (!existing) {
      throw new NotFoundException('Community recipe not found');
    }

    await this.prisma.communityRecipe.delete({ where: { id: existing.id } });
    await Promise.all([
      this.deleteLocalPreviewFile(existing.previewImageUrl),
      this.deleteLocalPreviewFile(existing.previewThumbUrl),
    ]);
    return { deleted: true, id: existing.id };
  }

  async removeOwn(
    userId: string,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.prisma.communityRecipe.findUnique({
      where: { id },
      select: {
        id: true,
        submittedByUserId: true,
        previewImageUrl: true,
        previewThumbUrl: true,
      },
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
    await Promise.all([
      this.deleteLocalPreviewFile(existing.previewImageUrl),
      this.deleteLocalPreviewFile(existing.previewThumbUrl),
    ]);
    return { deleted: true, id: existing.id };
  }

  private buildWhere(
    query: QueryCommunityRecipesDto,
    status?: CommunityRecipeStatus,
  ): Prisma.CommunityRecipeWhereInput {
    const where: Prisma.CommunityRecipeWhereInput = {};
    if (status) {
      where.status = status;
    }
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
    return where;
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
    return [
      ...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
    ].slice(0, 8);
  }

  private detectImageExtension(buffer: Buffer): 'jpg' | 'png' | 'webp' | null {
    if (!buffer || buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'jpg';
    }
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return 'png';
    }
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'webp';
    }
    return null;
  }

  private async deleteLocalPreviewFile(
    previewUrl: string | null | undefined,
    keepFileNames?: Set<string>,
  ): Promise<void> {
    if (!previewUrl || !previewUrl.startsWith('/public/community-previews/')) {
      return;
    }
    const name = basename(previewUrl);
    if (!name || keepFileNames?.has(name)) return;

    const previewDir = resolve(process.cwd(), 'public', 'community-previews');
    const candidate = resolve(previewDir, name);
    if (!candidate.startsWith(previewDir + sep)) return;

    try {
      await unlink(candidate);
    } catch {
      // Ignore missing or already-removed file
    }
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
