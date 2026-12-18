import { Module } from '@nestjs/common';
import { CommunityRecipesController } from './community-recipes.controller';
import { CommunityRecipesService } from './community-recipes.service';

@Module({
  controllers: [CommunityRecipesController],
  providers: [CommunityRecipesService],
  exports: [CommunityRecipesService],
})
export class CommunityRecipesModule {}
