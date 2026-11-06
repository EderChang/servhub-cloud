import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { TrainingController, TrainingAdminController } from './training.controller';
import { TrainingService } from './training.service';
import { TrainingAdminService } from './training-admin.service';
import { TrainingQuizgenService } from './training-quizgen.service';
import { TrainingSeedService } from './training-seed.service';
import { TrainingVideoService } from './training-video.service';
import { TrainingLlmService } from './training-llm.service';
import { TrainingTaskService } from './training-task.service';

@Module({
  imports: [NotificationsModule],
  controllers: [TrainingController, TrainingAdminController],
  providers: [
    TrainingService,
    TrainingAdminService,
    TrainingQuizgenService,
    TrainingSeedService,
    TrainingVideoService,
    TrainingLlmService,
    TrainingTaskService,
  ],
  exports: [TrainingService, TrainingLlmService, TrainingTaskService],
})
export class TrainingModule {}
