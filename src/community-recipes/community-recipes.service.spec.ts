import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  CommunityRecipeSource,
  CommunityRecipeStatus,
  DynamicRangeMode,
  EffectStrength,
  FilmStockId,
  GrainMode,
  GrainSizeMode,
  WhiteBalanceMode,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { CommunityRecipesService } from './community-recipes.service';
import { CommunityRecipeSort } from './dto/query-community-recipes.dto';

function buildCommunityRecipeFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'fxw-kodak-portra-400',
    name: 'Kodak Portra 400',
    summary: 'Classic Chrome warm recipe.',
    source: CommunityRecipeSource.FUJIXWEEKLY,
    sourceName: 'Fujifilm X Weekly',
    sourceUrl: 'https://fujixweekly.com/example/',
    externalKey: 'kodak-portra-400',
    authorName: 'Ritchie Roesch',
    submittedByUserId: null,
    sensor: 'X-Trans V',
    cameraModel: 'X100VI',
    tags: ['classic-chrome', 'warm', 'kodak'],
    lighting: 'Daylight',
    featured: true,
    status: CommunityRecipeStatus.PUBLISHED,
    filmStock: FilmStockId.CLASSIC_CHROME,
    includeExposure: true,
    exposureEv: 0.33,
    dynamicRange: DynamicRangeMode.DR400,
    highlightTone: -1,
    shadowTone: -1,
    color: 2,
    colorChromeEffect: EffectStrength.STRONG,
    colorChromeBlue: EffectStrength.WEAK,
    wbMode: WhiteBalanceMode.KELVIN,
    wbKelvin: 5300,
    wbShiftRed: 2,
    wbShiftBlue: -5,
    clarity: -2,
    sharpness: -2,
    noiseReduction: -4,
    grain: GrainMode.WEAK,
    grainSize: GrainSizeMode.SMALL,
    sourceDynamicRangeLabel: 'DR400',
    sourceWbLabel: 'Daylight',
    sourceExposureNote: '+1/3 to +2/3',
    sourceIsoNote: 'Auto up to 6400',
    previewImageUrl: null,
    previewThumbUrl: null,
    sourceLikesCount: 1500,
    saveCount: 10,
    publishedAt: new Date('2024-05-01T00:00:00.000Z'),
    createdAt: new Date('2024-05-01T00:00:00.000Z'),
    updatedAt: new Date('2024-05-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('CommunityRecipesService', () => {
  let service: CommunityRecipesService;
  let prisma: {
    communityRecipe: {
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      groupBy: jest.Mock;
    };
    communityRecipeSave: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    customRecipe: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
    user: {
      findUnique: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      communityRecipe: {
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        groupBy: jest.fn(),
      },
      communityRecipeSave: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      customRecipe: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn((cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };

    service = new CommunityRecipesService(prisma as unknown as PrismaService);
  });

  it('lists published community recipes with search, filters, and pagination', async () => {
    const fixture = buildCommunityRecipeFixture();
    prisma.communityRecipe.findMany.mockResolvedValue([fixture]);
    prisma.communityRecipe.count.mockResolvedValue(1);

    const result = await service.findAll({
      q: 'Portra',
      source: CommunityRecipeSource.FUJIXWEEKLY,
      filmStock: FilmStockId.CLASSIC_CHROME,
      tag: 'warm',
      sort: CommunityRecipeSort.POPULAR,
      page: 1,
      limit: 12,
    });

    expect(result.items).toHaveLength(1);
    expect(result.pagination).toEqual({
      page: 1,
      limit: 12,
      total: 1,
      totalPages: 1,
    });
    const findManyCalls = prisma.communityRecipe.findMany.mock.calls as Array<
      [
        {
          where: Record<string, unknown>;
          skip: number;
          take: number;
        },
      ]
    >;
    expect(findManyCalls[0][0].skip).toBe(0);
    expect(findManyCalls[0][0].take).toBe(12);
    expect(findManyCalls[0][0].where).toMatchObject({
      status: CommunityRecipeStatus.PUBLISHED,
      source: CommunityRecipeSource.FUJIXWEEKLY,
      filmStock: FilmStockId.CLASSIC_CHROME,
      tags: { has: 'warm' },
    });
  });

  it('clones a community recipe to custom recipes and increments saveCount once per user', async () => {
    const fixture = buildCommunityRecipeFixture();
    prisma.communityRecipe.findFirst.mockResolvedValue(fixture);
    prisma.communityRecipeSave.findUnique.mockResolvedValue(null);
    prisma.customRecipe.create.mockResolvedValue({
      id: '22222222-2222-4222-8222-222222222222',
      userId: 'user-1',
      sourceCommunityRecipeId: fixture.id,
      name: 'My Portra Copy',
      filmStock: fixture.filmStock,
    });
    prisma.communityRecipeSave.create.mockResolvedValue({ id: 'save-1' });
    prisma.communityRecipe.update.mockResolvedValue({ saveCount: 11 });

    const res = await service.saveToCustomRecipes('user-1', fixture.slug, {
      name: 'My Portra Copy',
    });

    expect(res.saved).toBe(true);
    expect(res.alreadySaved).toBe(false);
    expect(res.saveCount).toBe(11);
    expect(prisma.communityRecipe.update).toHaveBeenCalledWith({
      where: { id: fixture.id },
      data: { saveCount: { increment: 1 } },
      select: { saveCount: true },
    });
  });

  it('does not double-increment saveCount when the same user saves again', async () => {
    const fixture = buildCommunityRecipeFixture({ saveCount: 11 });
    prisma.communityRecipe.findFirst.mockResolvedValue(fixture);
    prisma.communityRecipeSave.findUnique.mockResolvedValue({
      id: 'save-1',
      userId: 'user-1',
      communityRecipeId: fixture.id,
    });
    prisma.customRecipe.create.mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
      userId: 'user-1',
      sourceCommunityRecipeId: fixture.id,
      name: fixture.name,
      filmStock: fixture.filmStock,
    });

    const res = await service.saveToCustomRecipes('user-1', fixture.id, {});

    expect(res.alreadySaved).toBe(true);
    expect(res.saveCount).toBe(11);
    expect(prisma.communityRecipe.update).not.toHaveBeenCalled();
  });

  it('rejects private or non-public sourceUrl values on community submission', async () => {
    await expect(
      service.create('user-1', {
        name: 'Test Recipe',
        filmStock: FilmStockId.CLASSIC_CHROME,
        sourceUrl: 'http://127.0.0.1:8080/internal',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('forbids deleting community recipes submitted by another user or imported from external sources', async () => {
    prisma.communityRecipe.findUnique.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      submittedByUserId: null,
    });

    await expect(
      service.removeOwn('user-1', '11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('throws NotFoundException when publishing a custom recipe not owned by the user', async () => {
    prisma.customRecipe.findFirst.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({ displayName: 'Phi' });

    await expect(
      service.publishFromCustom(
        'user-1',
        '99999999-9999-4999-8999-999999999999',
        {},
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects non-image buffers when saving preview images as admin', async () => {
    prisma.communityRecipe.findUnique.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      previewImageUrl: null,
      previewThumbUrl: null,
    });

    await expect(
      service.savePreviewImageAsAdmin(
        '11111111-1111-4111-8111-111111111111',
        Buffer.from('not-an-image-buffer'),
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
