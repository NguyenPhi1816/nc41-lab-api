#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_PATH = path.join(__dirname, 'data', 'community-recipes.json');

const BATCH_SIZE = 25;

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error(
      '[seed-community] DATABASE_URL is not set. Skipping community recipe seed.',
    );
    process.exit(0);
  }

  const raw = await readFile(DATA_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  const recipes = Array.isArray(parsed) ? parsed : parsed.recipes;

  if (!Array.isArray(recipes) || recipes.length === 0) {
    console.warn('[seed-community] No recipes found in dataset.');
    return;
  }

  const prisma = new PrismaClient();
  let upserted = 0;

  try {
    for (let i = 0; i < recipes.length; i += BATCH_SIZE) {
      const batch = recipes.slice(i, i + BATCH_SIZE);

      await prisma.$transaction(
        batch.map((item) => {
          const payload = {
            slug: item.slug,
            name: item.name,
            summary: item.summary ?? '',
            source: item.source,
            sourceName: item.sourceName,
            sourceUrl: item.sourceUrl ?? null,
            externalKey: item.externalKey ?? item.slug,
            authorName: item.authorName,
            sensor: item.sensor ?? null,
            cameraModel: item.cameraModel ?? null,
            tags: Array.isArray(item.tags) ? item.tags : [],
            lighting: item.lighting ?? null,
            featured: Boolean(item.featured),
            status: 'PUBLISHED',
            filmStock: item.filmStock,
            includeExposure: Boolean(item.includeExposure),
            exposureEv: Number(item.exposureEv ?? 0),
            dynamicRange: item.dynamicRange ?? 'DR100',
            highlightTone: Number(item.highlightTone ?? 0),
            shadowTone: Number(item.shadowTone ?? 0),
            color: Number(item.color ?? 0),
            colorChromeEffect: item.colorChromeEffect ?? 'OFF',
            colorChromeBlue: item.colorChromeBlue ?? 'OFF',
            wbMode: item.wbMode ?? 'AUTO',
            wbKelvin: Number(item.wbKelvin ?? 5500),
            wbShiftRed: Number(item.wbShiftRed ?? 0),
            wbShiftBlue: Number(item.wbShiftBlue ?? 0),
            clarity: Number(item.clarity ?? 0),
            sharpness: Number(item.sharpness ?? 0),
            noiseReduction: Number(item.noiseReduction ?? 0),
            grain: item.grain ?? 'OFF',
            grainSize: item.grainSize ?? 'SMALL',
            sourceDynamicRangeLabel: item.sourceDynamicRangeLabel ?? null,
            sourceWbLabel: item.sourceWbLabel ?? null,
            sourceExposureNote: item.sourceExposureNote ?? null,
            sourceIsoNote: item.sourceIsoNote ?? null,
            sourceLikesCount: Number(item.sourceLikesCount ?? 0),
            publishedAt: item.publishedAt ? new Date(item.publishedAt) : null,
          };

          return prisma.communityRecipe.upsert({
            where: {
              source_externalKey: {
                source: payload.source,
                externalKey: payload.externalKey,
              },
            },
            create: payload,
            update: {
              // Preserve user-generated saveCount and status moderation while updating catalog fields
              name: payload.name,
              summary: payload.summary,
              sourceName: payload.sourceName,
              sourceUrl: payload.sourceUrl,
              authorName: payload.authorName,
              sensor: payload.sensor,
              cameraModel: payload.cameraModel,
              tags: payload.tags,
              lighting: payload.lighting,
              featured: payload.featured,
              filmStock: payload.filmStock,
              includeExposure: payload.includeExposure,
              exposureEv: payload.exposureEv,
              dynamicRange: payload.dynamicRange,
              highlightTone: payload.highlightTone,
              shadowTone: payload.shadowTone,
              color: payload.color,
              colorChromeEffect: payload.colorChromeEffect,
              colorChromeBlue: payload.colorChromeBlue,
              wbMode: payload.wbMode,
              wbKelvin: payload.wbKelvin,
              wbShiftRed: payload.wbShiftRed,
              wbShiftBlue: payload.wbShiftBlue,
              clarity: payload.clarity,
              sharpness: payload.sharpness,
              noiseReduction: payload.noiseReduction,
              grain: payload.grain,
              grainSize: payload.grainSize,
              sourceDynamicRangeLabel: payload.sourceDynamicRangeLabel,
              sourceWbLabel: payload.sourceWbLabel,
              sourceExposureNote: payload.sourceExposureNote,
              sourceIsoNote: payload.sourceIsoNote,
              sourceLikesCount: payload.sourceLikesCount,
              publishedAt: payload.publishedAt,
            },
          });
        }),
      );

      upserted += batch.length;
    }

    console.log(
      `[seed-community] Successfully upserted ${upserted} community recipes.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[seed-community] Failed:', err);
  process.exit(1);
});
