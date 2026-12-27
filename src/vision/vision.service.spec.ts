import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VisionService } from './vision.service';

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function makeConfig(overrides?: Record<string, unknown>): ConfigService {
  const values: Record<string, unknown> = {
    'vision.modalInternalSecret': 'secret-123',
    'vision.fluxFillBaseUrl': 'https://flux-test.modal.run',
    'vision.fluxFillTimeoutMs': 180_000,
    ...overrides,
  };
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('VisionService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('rejects non-PNG mask uploads on inpaint', async () => {
    const service = new VisionService(makeConfig());
    const jpegBytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    await expect(
      service.inpaintObject(
        {
          buffer: jpegBytes,
          mimetype: 'image/jpeg',
          originalname: 'source.jpg',
          size: jpegBytes.length,
        },
        {
          buffer: jpegBytes,
          mimetype: 'image/jpeg',
          originalname: 'mask.jpg',
          size: jpegBytes.length,
        },
        undefined,
        '10.0.0.5',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects non-image uploads with invalid magic bytes', async () => {
    const service = new VisionService(makeConfig());
    const badFile = {
      buffer: Buffer.from('not-a-valid-image-file'),
      mimetype: 'image/png',
      originalname: 'fake.png',
      size: 22,
    };
    const maskFile = {
      buffer: VALID_PNG_BYTES,
      mimetype: 'image/png',
      originalname: 'mask.png',
      size: VALID_PNG_BYTES.length,
    };
    await expect(
      service.inpaintObject(badFile, maskFile, undefined, '127.0.0.1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects deprecated fast mode on inpaint', async () => {
    const service = new VisionService(makeConfig());
    const file = {
      buffer: VALID_PNG_BYTES,
      mimetype: 'image/png',
      originalname: 'source.png',
      size: VALID_PNG_BYTES.length,
    };
    await expect(
      service.inpaintObject(
        file,
        file,
        JSON.stringify({ mode: 'fast' }),
        '10.0.0.6',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('routes inpaint requests to MODAL_FLUX_FILL_BASE_URL with bearer auth', async () => {
    const mockPatch = {
      x: 100,
      y: 60,
      width: 300,
      height: 220,
      imageWidth: 1536,
      imageHeight: 1024,
      patchPngBase64: 'iVBORw0KGgo=',
      inpaintMs: 6500,
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockPatch),
    });
    global.fetch = fetchMock;

    const service = new VisionService(makeConfig());
    const file = {
      buffer: VALID_PNG_BYTES,
      mimetype: 'image/png',
      originalname: 'source.png',
      size: VALID_PNG_BYTES.length,
    };

    const result = await service.inpaintObject(
      file,
      file,
      JSON.stringify({ mode: 'generative', dilatePx: 10, featherPx: 8 }),
      '10.0.0.7',
    );

    expect(result).toEqual(mockPatch);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://flux-test.modal.run/inpaint');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer secret-123',
    );
    const body = init.body as FormData;
    const rawOptions = body.get('options');
    if (typeof rawOptions !== 'string') {
      throw new Error('Expected options field to be a JSON string');
    }
    const forwardedOpts = JSON.parse(rawOptions) as Record<string, unknown>;
    expect(forwardedOpts).toEqual({ dilatePx: 10, featherPx: 8 });
  });

  it('throws ServiceUnavailableException when MODAL_FLUX_FILL_BASE_URL is not configured', async () => {
    const service = new VisionService(
      makeConfig({ 'vision.fluxFillBaseUrl': '' }),
    );
    const file = {
      buffer: VALID_PNG_BYTES,
      mimetype: 'image/png',
      originalname: 'source.png',
      size: VALID_PNG_BYTES.length,
    };

    await expect(
      service.inpaintObject(file, file, undefined, '10.0.0.8'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('warms up FLUX.1 Fill endpoint via warmupFluxFill', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok' }),
    });
    global.fetch = fetchMock;

    const service = new VisionService(makeConfig());
    const result = await service.warmupFluxFill('10.0.0.9');

    expect(result).toEqual({ ok: true, status: 'ok' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://flux-test.modal.run/health');
    expect(init.method).toBe('GET');
  });

  it('enforces per-IP rate limiting on warmupFluxFill', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok' }),
    });

    const service = new VisionService(makeConfig());
    for (let i = 0; i < 12; i++) {
      await service.warmupFluxFill('192.168.1.99');
    }
    try {
      await service.warmupFluxFill('192.168.1.99');
      fail('Expected HttpException 429');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });
});
