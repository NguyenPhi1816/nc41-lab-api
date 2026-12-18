#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(
  ROOT_DIR,
  'prisma',
  'data',
  'community-recipes.json',
);

const ALLOWED_HOSTS = new Set([
  'fujixweekly.com',
  'www.fujixweekly.com',
  'public-api.wordpress.com',
  'fujistyleapp.com',
  'www.fujistyleapp.com',
]);

const USER_AGENT =
  'NC41LabRecipeAggregator/1.0 (+https://github.com/nc41-lab; respectful public metadata collector)';

const args = process.argv.slice(2);
function getNumArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  if (!hit) return fallback;
  const parsed = Number.parseInt(hit.slice(prefix.length), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const FXW_LIMIT = getNumArg('fxw-limit', 120);
const FUJISTYLE_LIMIT = getNumArg('fujistyle-limit', 120);
const CONCURRENCY = getNumArg('concurrency', 6);

function assertSafeUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS URL: ${rawUrl}`);
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked non-allowlisted host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

async function fetchText(rawUrl, timeoutMs = 15000) {
  const safeUrl = assertSafeUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(safeUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/json,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${safeUrl}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(rawUrl, timeoutMs = 15000) {
  const text = await fetchText(rawUrl, timeoutMs);
  return JSON.parse(text);
}

function decodeHtmlEntities(input) {
  if (!input) return '';
  return input
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&frac13;/gi, '1/3')
    .replace(/&frac23;/gi, '2/3')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(value) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function mapFilmStock(rawLabel) {
  if (!rawLabel) return null;
  const normalized = rawLabel
    .toLowerCase()
    .replace(/[\s._/-]+/g, ' ')
    .trim();

  // Skip monochrome / sepia recipes because NC41 Lab FilmStockId supports 11 color stocks
  if (
    /\b(acros|monochrome|mono|sepia|b&w|black and white|bw)\b/.test(normalized)
  ) {
    return null;
  }

  if (normalized.includes('bleach') || normalized.includes('eterna bleach')) {
    return 'BLEACH_BYPASS';
  }
  if (normalized.includes('classic chrome')) return 'CLASSIC_CHROME';
  if (normalized.includes('classic neg')) return 'CLASSIC_NEG';
  if (normalized.includes('nostalgic neg')) return 'NOSTALGIC_NEG';
  if (normalized.includes('reala ace')) return 'REALA_ACE';
  if (normalized.includes('eterna')) return 'ETERNA';
  if (normalized.includes('pro neg hi') || normalized.includes('pro neg high'))
    return 'PRO_NEG_HI';
  if (normalized.includes('pro neg std') || normalized.includes('pro neg standard'))
    return 'PRO_NEG_STD';
  if (normalized.includes('velvia')) return 'VELVIA';
  if (normalized.includes('astia')) return 'ASTIA';
  if (normalized.includes('provia') || normalized.includes('standard'))
    return 'PROVIA';

  return null;
}

function mapDynamicRange(rawLabel) {
  const clean = (rawLabel || '').trim();
  const upper = clean.toUpperCase();
  if (upper.includes('400')) {
    return { dynamicRange: 'DR400', sourceDynamicRangeLabel: clean || 'DR400' };
  }
  if (upper.includes('200')) {
    return { dynamicRange: 'DR200', sourceDynamicRangeLabel: clean || 'DR200' };
  }
  if (upper.includes('100')) {
    return { dynamicRange: 'DR100', sourceDynamicRangeLabel: clean || 'DR100' };
  }
  if (upper.includes('AUTO')) {
    return {
      dynamicRange: 'DR200',
      sourceDynamicRangeLabel: clean || 'DR-Auto',
    };
  }
  return { dynamicRange: 'DR100', sourceDynamicRangeLabel: clean || null };
}

function mapEffectStrength(rawLabel) {
  if (!rawLabel) return 'OFF';
  const lower = rawLabel.toLowerCase();
  if (lower.includes('strong') || lower.includes('high')) return 'STRONG';
  if (lower.includes('weak') || lower.includes('low')) return 'WEAK';
  return 'OFF';
}

function mapGrain(rawLabel) {
  if (!rawLabel) return { grain: 'OFF', grainSize: 'SMALL' };
  const lower = rawLabel.toLowerCase();
  let grain = 'OFF';
  if (lower.includes('strong')) grain = 'STRONG';
  else if (lower.includes('weak')) grain = 'WEAK';
  else if (lower.includes('off') || lower.includes('none')) grain = 'OFF';

  const grainSize = lower.includes('large') ? 'LARGE' : 'SMALL';
  return { grain, grainSize };
}

function mapWhiteBalance(rawLabel) {
  const clean = (rawLabel || '').trim();
  const lower = clean.toLowerCase();

  let wbMode = 'AUTO';
  let wbKelvin = 5500;
  let wbShiftRed = 0;
  let wbShiftBlue = 0;

  const kelvinMatch = clean.match(/(\d{4,5})\s*k\b/i);
  if (kelvinMatch) {
    wbMode = 'KELVIN';
    wbKelvin = clamp(Number.parseInt(kelvinMatch[1], 10), 2500, 10000);
  } else if (lower.includes('white priority') || lower.includes('awb-w') || lower.includes('auto w')) {
    wbMode = 'WHITE_PRIORITY';
    wbKelvin = 5500;
  } else if (
    lower.includes('ambiance') ||
    lower.includes('ambience') ||
    lower.includes('awb-a') ||
    lower.includes('auto a')
  ) {
    wbMode = 'AMBIANCE_PRIORITY';
    wbKelvin = 5500;
  } else if (lower.includes('daylight') || lower.includes('fine') || lower.includes('sunlight')) {
    wbMode = 'KELVIN';
    wbKelvin = 5300;
  } else if (lower.includes('shade')) {
    wbMode = 'KELVIN';
    wbKelvin = 7000;
  } else if (lower.includes('fluorescent 1') || lower.includes('fluorescent light 1')) {
    wbMode = 'KELVIN';
    wbKelvin = 6500;
  } else if (lower.includes('fluorescent 2') || lower.includes('fluorescent light 2')) {
    wbMode = 'KELVIN';
    wbKelvin = 4200;
  } else if (lower.includes('fluorescent 3') || lower.includes('fluorescent light 3')) {
    wbMode = 'KELVIN';
    wbKelvin = 3700;
  } else if (lower.includes('fluorescent')) {
    wbMode = 'KELVIN';
    wbKelvin = 4200;
  } else if (lower.includes('incandescent') || lower.includes('tungsten')) {
    wbMode = 'KELVIN';
    wbKelvin = 3000;
  } else if (lower.includes('underwater')) {
    wbMode = 'KELVIN';
    wbKelvin = 5000;
  } else {
    wbMode = 'AUTO';
    wbKelvin = 5500;
  }

  // Extract R/B shift when embedded in white balance line (e.g. "+2 Red & -4 Blue" or "R:+2 B:-4")
  const redMatch =
    clean.match(/([+-]?\d+)\s*(?:red|r\b)/i) ||
    clean.match(/\b(?:red|r)\s*[:=]?\s*([+-]?\d+)/i);
  const blueMatch =
    clean.match(/([+-]?\d+)\s*(?:blue|b\b)/i) ||
    clean.match(/\b(?:blue|b)\s*[:=]?\s*([+-]?\d+)/i);

  if (redMatch) {
    wbShiftRed = clamp(Number.parseInt(redMatch[1], 10), -9, 9);
  }
  if (blueMatch) {
    wbShiftBlue = clamp(Number.parseInt(blueMatch[1], 10), -9, 9);
  }

  // Clean display label without shift suffix
  const baseLabel = clean
    .replace(/[,(].*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    wbMode,
    wbKelvin,
    wbShiftRed,
    wbShiftBlue,
    sourceWbLabel: baseLabel || clean || null,
  };
}

function parseSignedFloat(rawValue, fallback = 0) {
  if (!rawValue) return fallback;
  const normalized = String(rawValue)
    .replace(/[−–—]/g, '-')
    .replace(/,/g, '.')
    .trim();
  const match = normalized.match(/[+-]?\d+(?:\.\d+)?/);
  if (!match) return fallback;
  const num = Number.parseFloat(match[0]);
  return Number.isFinite(num) ? num : fallback;
}

function parseExposureEv(rawValue) {
  if (!rawValue) {
    return { includeExposure: false, exposureEv: 0, sourceExposureNote: null };
  }
  const clean = String(rawValue)
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  const tokenRegex = /([+-]?)\s*(\d+)\s*(?:(\d)\s*\/\s*(\d))|([+-]?)\s*(\d)\s*\/\s*(\d)|([+-]?\d+(?:\.\d+)?)/g;
  const values = [];
  for (const m of clean.matchAll(tokenRegex)) {
    if (m[2] !== undefined && m[3] !== undefined && m[4] !== undefined) {
      const sign = m[1] === '-' ? -1 : 1;
      const whole = Number.parseFloat(m[2]);
      const frac = Number.parseFloat(m[3]) / Number.parseFloat(m[4]);
      values.push(sign * (whole + frac));
    } else if (m[6] !== undefined && m[7] !== undefined) {
      const sign = m[5] === '-' ? -1 : 1;
      values.push(sign * (Number.parseFloat(m[6]) / Number.parseFloat(m[7])));
    } else if (m[8] !== undefined) {
      values.push(Number.parseFloat(m[8]));
    }
  }

  const validValues = values.filter((v) => Number.isFinite(v) && Math.abs(v) <= 3);
  if (validValues.length === 0) {
    return { includeExposure: false, exposureEv: 0, sourceExposureNote: clean };
  }

  const avg =
    validValues.length >= 2
      ? (validValues[0] + validValues[1]) / 2
      : validValues[0];
  const rounded = clamp(Math.round(avg * 3) / 3, -3, 3);
  const roundedClean = Math.round(rounded * 100) / 100;

  return {
    includeExposure: Math.abs(roundedClean) > 0.01,
    exposureEv: roundedClean,
    sourceExposureNote: clean,
  };
}

function inferTagsAndLighting(recipe) {
  const tags = new Set();
  const lowerName = recipe.name.toLowerCase();

  const stockTagMap = {
    PROVIA: 'provia',
    VELVIA: 'velvia',
    ASTIA: 'astia',
    CLASSIC_CHROME: 'classic-chrome',
    CLASSIC_NEG: 'classic-neg',
    NOSTALGIC_NEG: 'nostalgic-neg',
    REALA_ACE: 'reala-ace',
    ETERNA: 'eterna',
    PRO_NEG_HI: 'pro-neg-hi',
    PRO_NEG_STD: 'pro-neg-std',
    BLEACH_BYPASS: 'bleach-bypass',
  };
  if (stockTagMap[recipe.filmStock]) {
    tags.add(stockTagMap[recipe.filmStock]);
  }

  if (recipe.wbShiftRed >= 2 || recipe.wbShiftBlue <= -2 || recipe.wbKelvin >= 5800) {
    tags.add('warm');
  } else if (recipe.wbShiftBlue >= 2 || recipe.wbShiftRed <= -2 || (recipe.wbMode === 'KELVIN' && recipe.wbKelvin <= 4300)) {
    tags.add('cool');
  }

  if (/kodak|portra|gold|ultramax|ektar|kodachrome|colorplus/i.test(lowerName)) {
    tags.add('kodak');
    tags.add('vintage');
  }
  if (/fuji|superia|pro\s*400h|velvia|astia|reala|provia|c200|x-tra/i.test(lowerName)) {
    tags.add('fujicolor');
  }
  if (/cinestill|800t|cine|cinema|movie|film|tungsten|neon/i.test(lowerName)) {
    tags.add('cinematic');
  }
  if (/night|800t|tungsten|neon|moon|midnight/i.test(lowerName)) {
    tags.add('night');
  }
  if (/portrait|skin|astia|pro neg|portra/i.test(lowerName)) {
    tags.add('portrait');
  }
  if (/street|cuban|urban|chrome|daily|everyday|every day/i.test(lowerName)) {
    tags.add('street');
  }
  if (/summer|sun|golden|warm|autumn|sunset|beach/i.test(lowerName)) {
    tags.add('golden-hour');
  }
  if (/vintage|retro|nostalg|70s|80s|90s|analog|classic/i.test(lowerName)) {
    tags.add('vintage');
  }
  if (recipe.grain !== 'OFF') {
    tags.add('grainy');
  }

  let lighting = 'All-Day';
  if (
    /night|800t|tungsten|neon|midnight/i.test(lowerName) ||
    (recipe.wbMode === 'KELVIN' && recipe.wbKelvin <= 3800)
  ) {
    lighting = 'Night';
  } else if (/golden|sunset|autumn|amber|sun/i.test(lowerName)) {
    lighting = 'Golden Hour';
  } else if (/overcast|cloud|rain|fog|mist|winter/i.test(lowerName)) {
    lighting = 'Overcast';
  } else if (/daylight|summer|beach|bright/i.test(lowerName) || recipe.sourceWbLabel?.toLowerCase().includes('daylight')) {
    lighting = 'Daylight';
  }

  return {
    tags: [...tags].slice(0, 8),
    lighting,
  };
}

function formatFilmStockDisplay(filmStock) {
  const map = {
    PROVIA: 'Provia',
    VELVIA: 'Velvia',
    ASTIA: 'Astia',
    CLASSIC_CHROME: 'Classic Chrome',
    CLASSIC_NEG: 'Classic Neg.',
    NOSTALGIC_NEG: 'Nostalgic Neg.',
    REALA_ACE: 'Reala Ace',
    ETERNA: 'Eterna',
    PRO_NEG_HI: 'PRO Neg. Hi',
    PRO_NEG_STD: 'PRO Neg. Std',
    BLEACH_BYPASS: 'Eterna Bleach Bypass',
  };
  return map[filmStock] || filmStock;
}

function buildFactualSummary(recipe) {
  const wbDesc =
    recipe.sourceWbLabel ||
    (recipe.wbMode === 'KELVIN' ? `${recipe.wbKelvin}K` : recipe.wbMode);
  const shiftStr = `R${recipe.wbShiftRed >= 0 ? '+' : ''}${recipe.wbShiftRed}, B${recipe.wbShiftBlue >= 0 ? '+' : ''}${recipe.wbShiftBlue}`;
  const drStr = recipe.sourceDynamicRangeLabel || recipe.dynamicRange;
  const hStr = `${recipe.highlightTone >= 0 ? '+' : ''}${recipe.highlightTone}`;
  const sStr = `${recipe.shadowTone >= 0 ? '+' : ''}${recipe.shadowTone}`;
  const cStr = `${recipe.color >= 0 ? '+' : ''}${recipe.color}`;
  return `${formatFilmStockDisplay(recipe.filmStock)} base with ${wbDesc} (${shiftStr}), ${drStr}, Highlight ${hStr}, Shadow ${sStr}, Color ${cStr}.`;
}

function isIconicName(name) {
  return /kodak portra 400|reggie'?s portra|classic cuban|kodak gold 200|cinestill 800t|pacific blues|summer chrome|kodachrome 64|portra 800|superia|pro 400h|classic continental|vibrant arizona/i.test(
    name,
  );
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        results[idx] = await worker(items[idx], idx);
      } catch {
        results[idx] = null;
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () =>
    runWorker(),
  );
  await Promise.all(workers);
  return results;
}

/* =========================================================================
 * SOURCE 1: Fujifilm X Weekly (public hub pages + WordPress.com public API)
 * ========================================================================= */
function cleanFxwTitle(rawTitle) {
  let title = decodeHtmlEntities(rawTitle);
  title = title
    .replace(/\s*[—–|-]\s*Fujifilm.*$/i, '')
    .replace(/\s*[—–|-]\s*Fuji\s+X.*$/i, '')
    .replace(/\s*Film Simulation Recipe.*$/i, '')
    .replace(/\s*\(X-Trans[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return title.slice(0, 120);
}

function parseFxwPost(post, fallbackSensor) {
  if (!post?.content || !post?.title || !post?.URL) return null;

  // Skip patron-only / app-exclusive placeholder posts
  const rawHtml = post.content;
  const plainText = rawHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const lines = plainText
    .split('\n')
    .map((line) => decodeHtmlEntities(line))
    .filter((line) => line.length > 0 && line.length < 180);

  const settings = {};
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0 || colonIdx > 42) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (!settings.filmSimulation && /^film simulation\b/.test(key)) {
      settings.filmSimulation = val;
    } else if (!settings.dynamicRange && /^dynamic range\b/.test(key)) {
      settings.dynamicRange = val;
    } else if (!settings.grain && /^grain effect\b/.test(key)) {
      settings.grain = val;
    } else if (!settings.colorChromeEffect && /^color chrome effect\b/.test(key)) {
      settings.colorChromeEffect = val;
    } else if (
      !settings.colorChromeBlue &&
      /^color chrome (?:fx )?blue\b/.test(key)
    ) {
      settings.colorChromeBlue = val;
    } else if (!settings.whiteBalance && /^white balance\b/.test(key)) {
      settings.whiteBalance = val;
    } else if (!settings.highlight && /^highlights?\b/.test(key)) {
      settings.highlight = val;
    } else if (!settings.shadow && /^shadows?\b/.test(key)) {
      settings.shadow = val;
    } else if (!settings.color && /^color$/.test(key)) {
      settings.color = val;
    } else if (!settings.sharpness && /^sharpness\b/.test(key)) {
      settings.sharpness = val;
    } else if (
      !settings.noiseReduction &&
      /^(?:high iso nr|noise reduction|iso noise reduction)\b/.test(key)
    ) {
      settings.noiseReduction = val;
    } else if (!settings.clarity && /^clarity\b/.test(key)) {
      settings.clarity = val;
    } else if (!settings.iso && /^iso\b/.test(key)) {
      settings.iso = val;
    } else if (
      !settings.exposure &&
      /^exposure compensation\b/.test(key)
    ) {
      settings.exposure = val;
    } else if (!settings.toneCurve && /^tone curve\b/.test(key)) {
      settings.toneCurve = val;
    }
  }

  // Must at least have Film Simulation + White Balance to be a complete recipe
  if (!settings.filmSimulation || !settings.whiteBalance) return null;

  const filmStock = mapFilmStock(settings.filmSimulation);
  if (!filmStock) return null;

  // Handle combined "Tone Curve: H -1 S +1" format if highlight/shadow separate lines missing
  let highlightTone = parseSignedFloat(settings.highlight, 0);
  let shadowTone = parseSignedFloat(settings.shadow, 0);
  if (settings.toneCurve && !settings.highlight && !settings.shadow) {
    const hMatch = settings.toneCurve.match(/h(?:ighlight)?\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)/i);
    const sMatch = settings.toneCurve.match(/s(?:hadow)?\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)/i);
    if (hMatch) highlightTone = parseSignedFloat(hMatch[1], 0);
    if (sMatch) shadowTone = parseSignedFloat(sMatch[1], 0);
  }

  const { dynamicRange, sourceDynamicRangeLabel } = mapDynamicRange(
    settings.dynamicRange,
  );
  const wb = mapWhiteBalance(settings.whiteBalance);
  const { grain, grainSize } = mapGrain(settings.grain);
  const exp = parseExposureEv(settings.exposure);

  const name = cleanFxwTitle(post.title);
  if (!name || name.length < 2) return null;

  const fullTitle = decodeHtmlEntities(post.title);
  let sensor = fallbackSensor;
  if (/x-trans v\b|x100vi|x-t5|x-h2|x-t50|x-m5/i.test(fullTitle)) {
    sensor = 'X-Trans V';
  } else if (/x-trans iv\b|x100v|x-t4|x-pro3|x-e4|x-t30|x-s10/i.test(fullTitle)) {
    sensor = 'X-Trans IV';
  } else if (/x-trans iii\b|x100f|x-t2|x-pro2|x-e3/i.test(fullTitle)) {
    sensor = 'X-Trans III';
  }

  const cameraMatch = fullTitle.match(
    /\b(X100VI|X100V|X100F|X-T50|X-T5|X-T4|X-T30\s*II|X-T30|X-T3|X-Pro3|X-E4|X-H2S|X-H2|X-S20|X-S10|X-M5|GFX\d+[A-Z\s]*)\b/i,
  );

  const recipe = {
    slug: `fxw-${slugify(post.slug || name)}`,
    name,
    source: 'FUJIXWEEKLY',
    sourceName: 'Fujifilm X Weekly',
    sourceUrl: post.URL,
    externalKey: String(post.slug || post.ID),
    authorName: decodeHtmlEntities(post.author?.name || 'Ritchie Roesch'),
    sensor,
    cameraModel: cameraMatch ? cameraMatch[1].toUpperCase() : null,
    featured: isIconicName(name),
    filmStock,
    includeExposure: exp.includeExposure,
    exposureEv: exp.exposureEv,
    dynamicRange,
    highlightTone: clamp(highlightTone, -2, 4),
    shadowTone: clamp(shadowTone, -2, 4),
    color: clamp(parseSignedFloat(settings.color, 0), -4, 4),
    colorChromeEffect: mapEffectStrength(settings.colorChromeEffect),
    colorChromeBlue: mapEffectStrength(settings.colorChromeBlue),
    wbMode: wb.wbMode,
    wbKelvin: wb.wbKelvin,
    wbShiftRed: wb.wbShiftRed,
    wbShiftBlue: wb.wbShiftBlue,
    clarity: clamp(parseSignedFloat(settings.clarity, 0), -5, 5),
    sharpness: clamp(parseSignedFloat(settings.sharpness, 0), -4, 4),
    noiseReduction: clamp(parseSignedFloat(settings.noiseReduction, 0), -4, 4),
    grain,
    grainSize,
    sourceDynamicRangeLabel,
    sourceWbLabel: wb.sourceWbLabel,
    sourceExposureNote: exp.sourceExposureNote,
    sourceIsoNote: settings.iso ? settings.iso.slice(0, 120) : null,
    sourceLikesCount: 0,
    publishedAt: post.date ? new Date(post.date).toISOString() : null,
  };

  const { tags, lighting } = inferTagsAndLighting(recipe);
  recipe.tags = tags;
  recipe.lighting = lighting;
  recipe.summary = buildFactualSummary(recipe);
  return recipe;
}

async function scrapeFujifilmXWeekly(limit) {
  console.log(`[FXW] Collecting recipe index from X-Trans V & X-Trans IV hubs...`);
  const hubPages = [
    {
      url: 'https://fujixweekly.com/fujifilm-x-trans-v-recipes/',
      sensor: 'X-Trans V',
    },
    {
      url: 'https://fujixweekly.com/fujifilm-x-trans-iv-recipes/',
      sensor: 'X-Trans IV',
    },
  ];

  const slugMap = new Map();
  for (const hub of hubPages) {
    try {
      const html = await fetchText(hub.url);
      const matches =
        html.match(/https:\/\/fujixweekly\.com\/20\d\d\/\d\d\/\d\d\/([a-z0-9-]+)\//gi) ||
        [];
      for (const link of matches) {
        const slugMatch = link.match(/\/20\d\d\/\d\d\/\d\d\/([a-z0-9-]+)\//i);
        if (!slugMatch) continue;
        const slug = slugMatch[1].toLowerCase();
        // Skip non-recipe editorial links
        if (
          /^(its-here|why-the|introducing|the-first-7|the-essential-7|my-favorite|top-\d|best-\d|patron)/i.test(
            slug,
          )
        ) {
          continue;
        }
        if (!slugMap.has(slug)) {
          slugMap.set(slug, hub.sensor);
        }
      }
    } catch (err) {
      console.warn(`[FXW] Failed to load hub ${hub.url}:`, err.message);
    }
  }

  // Pull a bit more than `limit` to account for B&W / non-recipe posts skipped
  const candidates = [...slugMap.entries()].slice(0, Math.ceil(limit * 1.5));
  console.log(
    `[FXW] Found ${slugMap.size} unique candidate posts, fetching up to ${candidates.length}...`,
  );

  const parsed = await mapWithConcurrency(
    candidates,
    CONCURRENCY,
    async ([slug, sensor]) => {
      const apiUrl = `https://public-api.wordpress.com/rest/v1.1/sites/fujixweekly.com/posts/slug:${encodeURIComponent(slug)}?fields=ID,URL,title,slug,date,author,content`;
      const post = await fetchJson(apiUrl);
      return parseFxwPost(post, sensor);
    },
  );

  const valid = parsed.filter(Boolean).slice(0, limit);
  console.log(`[FXW] Collected ${valid.length} valid color recipes.`);
  return valid;
}

/* =========================================================================
 * SOURCE 2: FUJISTYLE (fujistyleapp.com public sitemap + recipe detail pages)
 * ========================================================================= */
function parseCompactCount(rawText) {
  if (!rawText) return 0;
  const clean = rawText.replace(/,/g, '').trim().toLowerCase();
  const m = clean.match(/(\d+(?:\.\d+)?)\s*([km])?/);
  if (!m) return 0;
  let num = Number.parseFloat(m[1]);
  if (m[2] === 'k') num *= 1000;
  if (m[2] === 'm') num *= 1000000;
  return Math.round(num);
}

function parseFujiStylePage(html, pageUrl) {
  const settingsStart = html.indexOf('Recipe Settings');
  if (settingsStart === -1) return null;

  // Limit to Recipe Settings block to avoid picking up "More recipes" cards below
  const overviewIdx = html.indexOf('Import to Camera', settingsStart);
  const settingsHtml = html.slice(
    settingsStart,
    overviewIdx > settingsStart ? overviewIdx : settingsStart + 18000,
  );

  // Extract setting label/value pairs from the Q-Menu grid cards
  const pairRegex =
    /<div class="min-w-0">\s*<p[^>]*>([^<]+)<\/p>\s*<p[^>]*>([^<]+)<\/p>\s*<\/div>/gi;
  const settings = {};
  for (const m of settingsHtml.matchAll(pairRegex)) {
    const label = decodeHtmlEntities(m[1]).toLowerCase();
    const val = decodeHtmlEntities(m[2]);
    if (label && val) {
      settings[label] = val;
    }
  }

  const filmStock = mapFilmStock(settings['film simulation']);
  if (!filmStock) return null;

  // Extract recipe title from <h1> or <title>
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTagMatch = html.match(/<title>([^<]+)<\/title>/i);
  let name = h1Match
    ? decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, ' '))
    : decodeHtmlEntities(titleTagMatch?.[1] || '')
        .replace(/\s*(?:Fujifilm Recipe)?\s*[–—|-].*$/i, '')
        .trim();
  name = name.slice(0, 120).trim();
  if (!name) return null;

  // Extract header metadata (Shared by, Likes, Sensor, Camera)
  const headerSlice = html
    .slice(0, settingsStart)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '\n');
  const headerLines = headerSlice
    .split('\n')
    .map((l) => decodeHtmlEntities(l))
    .filter(Boolean);

  let authorName = 'FUJISTYLE Community';
  const sharedIdx = headerLines.findIndex((l) => /^shared by$/i.test(l));
  if (sharedIdx !== -1 && headerLines[sharedIdx + 1]) {
    authorName = headerLines[sharedIdx + 1].slice(0, 80);
  }

  let sourceLikesCount = 0;
  const likesIdx = headerLines.findIndex((l) => /^likes$/i.test(l));
  if (likesIdx > 0) {
    sourceLikesCount = parseCompactCount(headerLines[likesIdx - 1]);
  }

  let cameraModel = null;
  const camIdx = headerLines.findIndex((l) => /^camera$/i.test(l));
  if (camIdx !== -1 && headerLines[camIdx + 1]) {
    cameraModel = headerLines[camIdx + 1].slice(0, 60);
  }

  const sensorLine = headerLines.find((l) =>
    /^X-Trans\s+(?:I|II|III|IV|V)\b|^Bayer\b|^GFX\b/i.test(l),
  );
  const sensor = sensorLine ? sensorLine.slice(0, 40) : null;

  const { dynamicRange, sourceDynamicRangeLabel } = mapDynamicRange(
    settings['dynamic range'],
  );
  const wb = mapWhiteBalance(settings['white balance'] || 'Auto');
  if (settings['wb shift red'] !== undefined) {
    wb.wbShiftRed = clamp(
      Math.round(parseSignedFloat(settings['wb shift red'], wb.wbShiftRed)),
      -9,
      9,
    );
  }
  if (settings['wb shift blue'] !== undefined) {
    wb.wbShiftBlue = clamp(
      Math.round(parseSignedFloat(settings['wb shift blue'], wb.wbShiftBlue)),
      -9,
      9,
    );
  }

  const { grain, grainSize } = mapGrain(settings['grain effect']);
  const exp = parseExposureEv(
    settings['exp. compensation'] || settings['exposure compensation'],
  );

  const slugMatch = pageUrl.match(/\/fujifilm-recipes\/([a-z0-9-]+)\/?$/i);
  const externalKey = slugMatch ? slugMatch[1].toLowerCase() : slugify(name);

  const recipe = {
    slug: `fs-${slugify(externalKey)}`,
    name,
    source: 'FUJISTYLE',
    sourceName: 'FUJISTYLE',
    sourceUrl: pageUrl,
    externalKey,
    authorName,
    sensor,
    cameraModel,
    featured: sourceLikesCount >= 1200 || isIconicName(name),
    filmStock,
    includeExposure: exp.includeExposure,
    exposureEv: exp.exposureEv,
    dynamicRange,
    highlightTone: clamp(parseSignedFloat(settings['highlight'], 0), -2, 4),
    shadowTone: clamp(parseSignedFloat(settings['shadow'], 0), -2, 4),
    color: clamp(parseSignedFloat(settings['color'], 0), -4, 4),
    colorChromeEffect: mapEffectStrength(settings['color chrome effect']),
    colorChromeBlue: mapEffectStrength(
      settings['color chrome fx blue'] || settings['color chrome blue'],
    ),
    wbMode: wb.wbMode,
    wbKelvin: wb.wbKelvin,
    wbShiftRed: wb.wbShiftRed,
    wbShiftBlue: wb.wbShiftBlue,
    clarity: clamp(parseSignedFloat(settings['clarity'], 0), -5, 5),
    sharpness: clamp(parseSignedFloat(settings['sharpness'], 0), -4, 4),
    noiseReduction: clamp(
      parseSignedFloat(
        settings['noise reduction'] || settings['high iso nr'],
        0,
      ),
      -4,
      4,
    ),
    grain,
    grainSize,
    sourceDynamicRangeLabel,
    sourceWbLabel: wb.sourceWbLabel,
    sourceExposureNote: exp.sourceExposureNote,
    sourceIsoNote: settings['iso'] ? settings['iso'].slice(0, 120) : null,
    sourceLikesCount,
    publishedAt: null,
  };

  const { tags, lighting } = inferTagsAndLighting(recipe);
  recipe.tags = tags;
  recipe.lighting = lighting;
  recipe.summary = buildFactualSummary(recipe);
  return recipe;
}

async function scrapeFujiStyle(limit) {
  console.log(`[FUJISTYLE] Loading featured directory + public sitemap...`);
  const orderedUrls = new Set();

  // Prioritize recipes linked on the main /fujifilm-recipes/ directory first (most popular!)
  try {
    const dirHtml = await fetchText('https://www.fujistyleapp.com/fujifilm-recipes/');
    const featuredLinks =
      dirHtml.match(/href="(\/fujifilm-recipes\/[a-z0-9-]+\/)"/gi) || [];
    for (const match of featuredLinks) {
      const pathPart = match.slice(6, -1);
      orderedUrls.add(`https://www.fujistyleapp.com${pathPart}`);
    }
  } catch (err) {
    console.warn('[FUJISTYLE] Failed to load directory:', err.message);
  }

  // Then supplement from public sitemap.xml
  try {
    const xml = await fetchText('https://www.fujistyleapp.com/sitemap.xml');
    const sitemapLinks =
      xml.match(
        /https:\/\/www\.fujistyleapp\.com\/fujifilm-recipes\/[a-z0-9-]+\//gi,
      ) || [];
    for (const url of sitemapLinks) {
      orderedUrls.add(url);
    }
  } catch (err) {
    console.warn('[FUJISTYLE] Failed to load sitemap:', err.message);
  }

  const candidates = [...orderedUrls].slice(0, Math.ceil(limit * 1.4));
  console.log(
    `[FUJISTYLE] Found ${orderedUrls.size} public recipe pages, fetching up to ${candidates.length}...`,
  );

  const parsed = await mapWithConcurrency(
    candidates,
    CONCURRENCY,
    async (pageUrl) => {
      const html = await fetchText(pageUrl);
      return parseFujiStylePage(html, pageUrl);
    },
  );

  const valid = parsed.filter(Boolean);
  valid.sort((a, b) => b.sourceLikesCount - a.sourceLikesCount);
  const selected = valid.slice(0, limit);
  console.log(`[FUJISTYLE] Collected ${selected.length} valid color recipes.`);
  return selected;
}

function deduplicateRecipes(recipes) {
  const seenKeys = new Set();
  const seenSlugs = new Set();
  const deduped = [];

  for (const recipe of recipes) {
    const sourceKey = `${recipe.source}:${recipe.externalKey}`;
    if (seenKeys.has(sourceKey)) continue;
    seenKeys.add(sourceKey);

    let uniqueSlug = recipe.slug;
    let suffix = 2;
    while (seenSlugs.has(uniqueSlug)) {
      uniqueSlug = `${recipe.slug.slice(0, 68)}-${suffix++}`;
    }
    seenSlugs.add(uniqueSlug);

    deduped.push({
      ...recipe,
      slug: uniqueSlug,
    });
  }

  return deduped;
}

async function main() {
  console.log(
    `Starting NC41 Lab community recipe scraper (FXW limit=${FXW_LIMIT}, FujiStyle limit=${FUJISTYLE_LIMIT})...`,
  );

  const [fxwRecipes, fsRecipes] = await Promise.all([
    scrapeFujifilmXWeekly(FXW_LIMIT),
    scrapeFujiStyle(FUJISTYLE_LIMIT),
  ]);

  const allRecipes = deduplicateRecipes([...fxwRecipes, ...fsRecipes]);

  const bySource = allRecipes.reduce((acc, r) => {
    acc[r.source] = (acc[r.source] || 0) + 1;
    return acc;
  }, {});
  const byFilmStock = allRecipes.reduce((acc, r) => {
    acc[r.filmStock] = (acc[r.filmStock] || 0) + 1;
    return acc;
  }, {});

  const payload = {
    generatedAt: new Date().toISOString(),
    totalCount: allRecipes.length,
    bySource,
    byFilmStock,
    recipes: allRecipes,
  };

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(`\nSaved ${allRecipes.length} community recipes to ${OUTPUT_PATH}`);
  console.log('By source:', bySource);
  console.log('By film stock:', byFilmStock);
}

main().catch((err) => {
  console.error('Scraper failed:', err);
  process.exit(1);
});
