import { Injectable } from '@nestjs/common';

export interface ApiInfoResponse {
  service: string;
  version: string;
  docs: string;
  health: string;
}

@Injectable()
export class AppService {
  getInfo(): ApiInfoResponse {
    return {
      service: 'NC41 Lab API',
      version: '1.0.0',
      docs: '/api/docs',
      health: '/api/v1/health',
    };
  }
}
