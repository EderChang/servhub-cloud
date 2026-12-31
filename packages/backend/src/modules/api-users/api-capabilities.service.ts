import { Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import {
  DYNAMIC_ENTITY_KEY,
  PERMISSIONS_KEY,
  type RequiredPermission,
} from '../../common/decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

/**
 * 全平台 API 能力清单（运行时自动发现）。
 *
 * 事实来源是 Nest 已注册的 controller / route 以及路由上的权限元数据，
 * 不再由前端或这里手工罗列实体。因此：
 *   - 新模块、新接口、新权限实体只要按规范加 @Controller / @RequirePermissions，
 *     重启后就会自动出现在这份清单里，API 用户无需改配置即可授权接入；
 *   - 配合「全平台接入」通配授权（entity='*', actions=['*']），
 *     连后续新增接口也会自动对 API 用户开放。
 *
 * 元数据键取自 @nestjs/swagger 的 DECORATORS（保持字符串写法，避免依赖其内部路径）：
 *   swagger/apiUseTags     -> @ApiTags，用作能力模块的中文名
 *   swagger/apiOperation   -> @ApiOperation.summary，用作接口说明
 */
const SWAGGER_TAGS_KEY = 'swagger/apiUseTags';
const SWAGGER_OPERATION_KEY = 'swagger/apiOperation';
const GLOBAL_PREFIX = '/api';

export interface ApiCapabilityRoute {
  method: string;
  path: string;
  summary?: string;
  /** 公开路由：无需任何身份即可访问 */
  public?: boolean;
}

export interface ApiCapability {
  /** 权限实体名，与 @RequirePermissions({ entity }) 一致 */
  entity: string;
  /** 中文模块名，来自 @ApiTags；没有时回退为 entity */
  label: string;
  /** 关联的模块标签（一个实体可能被多个 controller 使用） */
  modules: string[];
  /** 该实体在平台里实际出现过的操作 */
  actions: string[];
  routeCount: number;
  routes: ApiCapabilityRoute[];
}

export interface ApiCapabilitiesResult {
  generatedAt: string;
  globalPrefix: string;
  stats: {
    controllers: number;
    routes: number;
    entities: number;
    actions: number;
    /** 没有权限声明的接口：通过身份认证即可访问 */
    openRoutes: number;
    /** 动态实体接口：实体名来自 URL 参数，运行时由权限或通配授权判定 */
    dynamicRoutes: number;
    publicRoutes: number;
  };
  /** 平台里出现过的全部操作 */
  actions: string[];
  capabilities: ApiCapability[];
  openRoutes: ApiCapabilityRoute[];
  dynamicRoutes: ApiCapabilityRoute[];
}

interface CapabilityAccumulator {
  entity: string;
  modules: Set<string>;
  actions: Set<string>;
  routes: ApiCapabilityRoute[];
}

@Injectable()
export class ApiCapabilitiesService {
  private readonly scanner = new MetadataScanner();
  private cache: ApiCapabilitiesResult | null = null;

  constructor(private readonly discovery: DiscoveryService) {}

  /** method 级元数据优先于 class 级 */
  private firstMeta<T>(key: string, ...targets: unknown[]): T | undefined {
    for (const target of targets) {
      if (!target || (typeof target !== 'object' && typeof target !== 'function')) continue;
      const value = Reflect.getMetadata(key, target) as T | undefined;
      if (value !== undefined) return value;
    }
    return undefined;
  }

  private static asArray(value: unknown): string[] {
    if (value === undefined || value === null || value === '') return [''];
    const list = Array.isArray(value) ? value : [value];
    return list.map((item) => String(item));
  }

  private static joinPath(...parts: Array<string | number | undefined | null>): string {
    const segments = parts
      .filter((part) => part !== undefined && part !== null && String(part) !== '')
      .map((part) => String(part).replace(/(^\/+)|(\+$)/g, ''))
      .filter(Boolean);
    return `/${segments.join('/')}`;
  }

  list(): ApiCapabilitiesResult {
    // 路由表在进程启动后固定，缓存一次即可；服务重启（新增功能上线）会自动重新扫描
    if (this.cache) return this.cache;

    const capabilities = new Map<string, CapabilityAccumulator>();
    const openRoutes: ApiCapabilityRoute[] = [];
    const dynamicRoutes: ApiCapabilityRoute[] = [];
    const allActions = new Set<string>();
    let controllers = 0;
    let routeCount = 0;
    let publicRoutes = 0;

    const register = (
      entity: string,
      action: string,
      moduleLabel: string,
      route: ApiCapabilityRoute,
    ) => {
      if (!entity) return;
      allActions.add(action);
      let item = capabilities.get(entity);
      if (!item) {
        item = {
          entity,
          modules: new Set<string>(),
          actions: new Set<string>(),
          routes: [],
        };
        capabilities.set(entity, item);
      }
      if (moduleLabel) item.modules.add(moduleLabel);
      if (action) item.actions.add(action);
      if (!item.routes.some((r) => r.method === route.method && r.path === route.path)) {
        item.routes.push(route);
      }
    };

    for (const wrapper of this.discovery.getControllers()) {
      const metatype = wrapper.metatype as Function | undefined;
      const instance = wrapper.instance as object | undefined;
      if (!metatype || !instance) continue;

      const controllerPath = Reflect.getMetadata(PATH_METADATA, metatype) as unknown;
      if (controllerPath === undefined || controllerPath === null) continue;
      controllers += 1;

      const tags = (Reflect.getMetadata(SWAGGER_TAGS_KEY, metatype) as string[] | undefined) ?? [];
      const moduleLabel = tags.find((tag) => typeof tag === 'string' && tag.trim()) ?? '';
      const classPermissions =
        (Reflect.getMetadata(PERMISSIONS_KEY, metatype) as RequiredPermission[] | undefined) ?? [];
      const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, metatype) === true;
      const prototype = Object.getPrototypeOf(instance);
      if (!prototype) continue;

      for (const methodName of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[methodName] as unknown;
        if (typeof handler !== 'function') continue;
        const methodCode = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
        if (methodCode === undefined) continue; // 不是路由方法

        const methodNameLabel = (RequestMethod[methodCode] as string | undefined) ?? 'ALL';
        const operation = Reflect.getMetadata(SWAGGER_OPERATION_KEY, handler) as
          | { summary?: string }
          | undefined;
        const summary =
          operation && typeof operation.summary === 'string' ? operation.summary : undefined;
        const isPublic =
          classPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true;
        const permissions = this.firstMeta<RequiredPermission[]>(
          PERMISSIONS_KEY,
          handler,
          metatype,
        ) ?? classPermissions;
        const dynamicAction = this.firstMeta<string>(
          DYNAMIC_ENTITY_KEY,
          handler,
          metatype,
        );

        const basePaths = ApiCapabilitiesService.asArray(controllerPath);
        const subPaths = ApiCapabilitiesService.asArray(
          Reflect.getMetadata(PATH_METADATA, handler) as unknown,
        );

        for (const base of basePaths) {
          for (const sub of subPaths) {
            const path = ApiCapabilitiesService.joinPath(GLOBAL_PREFIX, base, sub);
            const route: ApiCapabilityRoute = { method: methodNameLabel, path };
            if (summary) route.summary = summary;
            if (isPublic) route.public = true;
            routeCount += 1;
            if (isPublic) publicRoutes += 1;

            if (permissions.length > 0) {
              for (const permission of permissions) {
                register(permission.entity, permission.action, moduleLabel, route);
              }
            } else if (dynamicAction) {
              // 动态实体（entityName 由 URL 决定）无法静态枚举，单独归类；
              // 通配授权或对应实体权限均可放行
              allActions.add(dynamicAction);
              dynamicRoutes.push(route);
            } else {
              openRoutes.push(route);
            }
          }
        }
      }
    }

    const capabilitiesList: ApiCapability[] = [...capabilities.values()]
      .map((item) => ({
        entity: item.entity,
        label: [...item.modules][0] ?? item.entity,
        modules: [...item.modules],
        actions: [...item.actions].sort((a, b) => String(a).localeCompare(String(b))),
        routeCount: item.routes.length,
        routes: item.routes.sort((a, b) =>
          a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
        ),
      }))
      .sort((a, b) => a.entity.localeCompare(b.entity));

    const result: ApiCapabilitiesResult = {
      generatedAt: new Date().toISOString(),
      globalPrefix: GLOBAL_PREFIX,
      stats: {
        controllers,
        routes: routeCount,
        entities: capabilitiesList.length,
        actions: allActions.size,
        openRoutes: openRoutes.length,
        dynamicRoutes: dynamicRoutes.length,
        publicRoutes,
      },
      actions: [...allActions].sort((a, b) => String(a).localeCompare(String(b))),
      capabilities: capabilitiesList,
      openRoutes: openRoutes.sort((a, b) => a.path.localeCompare(b.path)),
      dynamicRoutes: dynamicRoutes.sort((a, b) => a.path.localeCompare(b.path)),
    };
    this.cache = result;
    return result;
  }
}
