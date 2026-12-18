import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CommunityRecipesModule } from '../community-recipes/community-recipes.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminAuthGuard } from './guards/admin-auth.guard';

@Module({
  imports: [CommunityRecipesModule, JwtModule.register({})],
  controllers: [AdminController],
  providers: [AdminService, AdminAuthGuard],
})
export class AdminModule {}
