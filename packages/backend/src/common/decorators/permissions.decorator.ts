import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'permissions';
export const DYNAMIC_ENTITY_KEY = 'dynamicEntityAction';

export interface RequiredPermission {
  entity: string;
  action: string;
}

// 标记路由所需的权限 (静态实体)
export const RequirePermissions = (...permissions: RequiredPermission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
export const DynamicEntityPermission = (action: string) =>
  SetMetadata(DYNAMIC_ENTITY_KEY, action);
