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

  it('/api/v1/auth/google/config (GET) exposes non-sensitive Google OAuth scopes for Drive & Google Picker', () => {
    return request(app.getHttpServer())
      .get('/api/v1/auth/google/config')
      .expect(200)
      .expect((res) => {
        const body = res.body as {
          scopes: string[];
          driveRootFolderName: string;
          pickerAppId: string;
          supportsOfflineDrive: boolean;
        };
        expect(body.scopes).toContain(
          'https://www.googleapis.com/auth/drive.file',
        );
        expect(body.scopes).not.toContain(
          'https://www.googleapis.com/auth/drive.metadata.readonly',
        );
        expect(typeof body.pickerAppId).toBe('string');
        expect(typeof body.supportsOfflineDrive).toBe('boolean');
        expect(body.driveRootFolderName).toBe('NC41 Lab');
      });
  });

  it('/api/v1/auth/google/drive-token (GET) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .get('/api/v1/auth/google/drive-token')
      .expect(401);
  });

  it('/api/v1/auth/google/disconnect (POST) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/google/disconnect')
      .expect(401);
  });

  it('/api/v1/media/drive/import (POST) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .post('/api/v1/media/drive/import')
      .send({ sourceFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz' })
      .expect(401);
  });

  it('/api/v1/recipes (GET) requires JWT authentication', () => {
    return request(app.getHttpServer()).get('/api/v1/recipes').expect(401);
  });

  it('/api/v1/community-recipes/me/saved-ids (GET) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .get('/api/v1/community-recipes/me/saved-ids')
      .expect(401);
  });

  it('/api/v1/community-recipes (POST) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .post('/api/v1/community-recipes')
      .send({ name: 'Test', filmStock: 'CLASSIC_CHROME' })
      .expect(401);
  });

  it('/api/v1/community-recipes/:idOrSlug/save (POST) requires JWT authentication', () => {
    return request(app.getHttpServer())
      .post('/api/v1/community-recipes/fxw-easy-reala-ace/save')
      .send({})
      .expect(401);
  });
});
