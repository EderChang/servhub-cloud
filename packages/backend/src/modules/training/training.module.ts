import { Module } from '@nestjs/common';
import { TrainingController, TrainingAdminController } from './training.controller';
import { TrainingService } from './training.service';
import { TrainingAdminService } from './training-admin.service';
import { TrainingQuizgenService } from './training-quizgen.service';
import { TrainingSeedService } from './training-seed.service';

@Module({
  controllers: [TrainingController, TrainingAdminController],
  providers: [
    TrainingService,
    TrainingAdminService,
    TrainingQuizgenService,
    TrainingSeedService,
  ],
  exports: [TrainingService],
})
export class TrainingModule {}
