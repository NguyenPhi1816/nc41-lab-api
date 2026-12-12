import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return NC41 Lab API info', () => {
      expect(appController.getInfo()).toEqual({
        service: 'NC41 Lab API',
        version: '1.0.0',
        docs: '/api/docs',
        health: '/api/v1/health',
      });
    });
  });
});
