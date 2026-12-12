import { RequestMethod } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('NC41 Lab API (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1', {
      exclude: [{ path: '/', method: RequestMethod.GET }],
    });
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/ (GET) returns API metadata', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect({
        service: 'NC41 Lab API',
        version: '1.0.0',
        docs: '/api/docs',
        health: '/api/v1/health',
      });
  });

  it('/api/v1/auth/google/config (GET) exposes Google OAuth scopes including drive.file', () => {
    return request(app.getHttpServer())
      .get('/api/v1/auth/google/config')
      .expect(200)
      .expect((res) => {
        const body = res.body as { scopes: string[]; driveRootFolderName: string };
        expect(body.scopes).toContain(
          'https://www.googleapis.com/auth/drive.file',
        );
        expect(body.driveRootFolderName).toBe('NC41 Lab');
      });
  });

  it('/api/v1/recipes (GET) requires JWT authentication', () => {
    return request(app.getHttpServer()).get('/api/v1/recipes').expect(401);
  });
});
