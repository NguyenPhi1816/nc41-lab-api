import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { GoogleDriveTokenService } from './google-drive-token.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

@Module({
  imports: [UsersModule],
  controllers: [MediaController],
  providers: [GoogleDriveTokenService, MediaService],
  exports: [GoogleDriveTokenService, MediaService],
})
export class MediaModule {}
