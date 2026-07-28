import { PartialType } from '@nestjs/swagger';
import { CreateWorkflowDto } from './create-workflow.dto';

// 更新工作流 DTO (所有字段可选)
export class UpdateWorkflowDto extends PartialType(CreateWorkflowDto) {}
