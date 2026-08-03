import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateEntityDto,
  UpdateEntityDto,
  CreateFieldDto,
  UpdateFieldDto,
  CreateLayoutDto,
  UpdateLayoutDto,
  ReorderFieldsDto,
  FIELD_TYPES,
  LAYOUT_TYPES,
} from './dto';
import { toJsonString, fromJsonString, calculatePagination } from '../../common/utils/index';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
interface EntityOptions {
  copyTemplate?: {
    enabled: boolean;
    template: string;
    fields?: string[];
    separator?: string;
  };
  [key: string]: unknown;
}
interface FieldOptions {
  isSystem?: boolean;
  enumOptions?: Array<{ value: string; label: string; color?: string }>;
  linkEntity?: string;
  autoNumberPrefix?: string;
  autoNumberPadding?: number;
  [key: string]: unknown;
}
type JsonValue = unknown;
type InputJsonValue = unknown;
type FieldDefUpdateInput = Record<string, unknown>;
type LayoutDefUpdateInput = Record<string, unknown>;

@Injectable()
export class EntitiesService {
  constructor(private readonly prisma: PrismaService) {}
async findEntities(query?: PaginationDto) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? 50;
    const search = query?.search?.trim();
    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { label: { contains: search } },
      ];
    }
    const [total, items] = await Promise.all([
      this.prisma.entityDef.count({ where }),
      this.prisma.entityDef.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { fields: true, layouts: true },
      }),
    ]);
    return {
      items: items.map((item) => this.transformEntity(item)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async findAccessibleEntities(
    query: PaginationDto | undefined,
    user: AuthenticatedUser,
  ) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? 50;
    const search = query?.search?.trim();
    const where: Record<string, unknown> = {};

    if (!this.hasFullEntityMetadataAccess(user)) {
      const accessibleNames = Array.from(
        new Set(
          user.permissions
            .filter((permission) => permission.entity !== '*')
            .map((permission) => permission.entity),
        ),
      );
      if (accessibleNames.length === 0) {
        return {
          items: [],
          pagination: calculatePagination(0, page, pageSize),
        };
      }
      where.name = { in: accessibleNames };
    }

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { label: { contains: search } },
      ];
    }

    const [total, items] = await Promise.all([
      this.prisma.entityDef.count({ where }),
      this.prisma.entityDef.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          fields: { orderBy: { order: 'asc' } },
          layouts: { orderBy: [{ type: 'asc' }, { isDefault: 'desc' }] },
        },
      }),
    ]);

    return {
      items: items.map((item) => this.transformEntity(item)),
      pagination: calculatePagination(total, page, pageSize),
    };
  }

  async findEntityById(id: string) {
    const entity = await this.prisma.entityDef.findUnique({
      where: { id },
      include: {
        fields: { orderBy: { order: 'asc' } },
        layouts: { orderBy: [{ type: 'asc' }, { isDefault: 'desc' }] },
      },
    });
    if (!entity) {
      throw new NotFoundException('实体不存在');
    }
    return this.transformEntity(entity);
  }

  async findEntityByName(name: string) {
    const entity = await this.prisma.entityDef.findUnique({
      where: { name },
      include: {
        fields: { orderBy: { order: 'asc' } },
        layouts: { orderBy: [{ type: 'asc' }, { isDefault: 'desc' }] },
      },
    });
    if (!entity) {
      throw new NotFoundException(`实体 '${name}' 不存在`);
    }
    return this.transformEntity(entity);
  }

  async findAccessibleEntityByName(name: string, user: AuthenticatedUser) {
    if (!this.canAccessEntityMetadata(user, name)) {
      throw new ForbiddenException('权限不足，无法读取该实体定义');
    }
    return this.findEntityByName(name);
  }

  async createEntity(dto: CreateEntityDto) {
    const exists = await this.prisma.entityDef.findUnique({
      where: { name: dto.name },
      select: { id: true },
    });
    if (exists) {
      throw new ConflictException(`实体 '${dto.name}' 已存在`);
    }

    const entity = await this.prisma.entityDef.create({
      data: {
        name: dto.name,
        label: dto.label,
        labelSingular: dto.labelSingular ?? dto.label,
        labelPlural: dto.labelPlural ?? dto.label,
        description: dto.description,
        icon: dto.icon,
        color: dto.color,
        options: dto.options !== undefined ? toJsonString(dto.options) : null,
        isActive: dto.isActive ?? true,
      },
      include: { fields: true, layouts: true },
    });
    return this.transformEntity(entity);
  }

  async updateEntity(id: string, dto: UpdateEntityDto) {
    const entity = await this.getEntityOrThrow(id);

    // 系统预置实体的 name 不可修改
    if (entity.isSystem && dto.name && dto.name !== entity.name) {
      throw new ForbiddenException('系统预置实体的名称不可修改');
    }

    // 若修改 name 需校验唯一性
    if (dto.name && dto.name !== entity.name) {
      const dup = await this.prisma.entityDef.findUnique({
        where: { name: dto.name },
        select: { id: true },
      });
      if (dup && dup.id !== id) {
        throw new ConflictException(`实体 '${dto.name}' 已存在`);
      }
    }

    const updated = await this.prisma.entityDef.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.labelSingular !== undefined ? { labelSingular: dto.labelSingular } : {}),
        ...(dto.labelPlural !== undefined ? { labelPlural: dto.labelPlural } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.color !== undefined ? { color: dto.color || null } : {}),
        ...(dto.options !== undefined ? { options: dto.options !== null ? toJsonString(dto.options) : null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: { fields: { orderBy: { order: 'asc' } }, layouts: true },
    });
    return this.transformEntity(updated);
  }

  async deleteEntity(id: string) {
    const entity = await this.getEntityOrThrow(id);
    await this.prisma.entityDef.delete({ where: { id } });
    return { success: true, message: `实体 '${entity.name}' 已删除` };
  }
async findFields(entityId: string) {
    await this.getEntityOrThrow(entityId);
    const fields = await this.prisma.fieldDef.findMany({
      where: { entityId },
      orderBy: { order: 'asc' },
    });
    return fields.map((f) => this.transformField(f));
  }

  async createField(entityId: string, dto: CreateFieldDto) {
    const entity = await this.getEntityOrThrow(entityId);

    if (!FIELD_TYPES.includes(dto.type as (typeof FIELD_TYPES)[number])) {
      throw new BadRequestException(`不支持的字段类型: ${dto.type}`);
    }

    // 校验字段名唯一
    const dup = await this.prisma.fieldDef.findUnique({
      where: { entityId_name: { entityId, name: dto.name } },
      select: { id: true },
    });
    if (dup) {
      throw new ConflictException(`字段 '${dto.name}' 已存在`);
    }
    const options = (dto.options ?? undefined) as FieldOptions | undefined;
    if ((dto.type === 'enum' || dto.type === 'multiEnum') && (!options || !options.enumOptions || options.enumOptions.length === 0)) {
      throw new BadRequestException('枚举字段必须提供 enumOptions 选项');
    }
    const lastField = await this.prisma.fieldDef.findFirst({
      where: { entityId },
      orderBy: { order: 'desc' },
      select: { order: true },
    });
    const order = dto.order ?? (lastField ? lastField.order + 1 : 0);

    const field = await this.prisma.fieldDef.create({
      data: {
        entityId: entity.id,
        name: dto.name,
        label: dto.label,
        type: dto.type,
        isRequired: dto.isRequired ?? false,
        isUnique: dto.isUnique ?? false,
        isSearchable: dto.isSearchable ?? false,
        isAudited: dto.isAudited ?? false,
        defaultValue: dto.defaultValue !== undefined ? toJsonString(dto.defaultValue) : null,
        options: dto.options !== undefined ? toJsonString(dto.options) : null,
        maxLength: dto.maxLength ?? null,
        minLength: dto.minLength ?? null,
        validationPattern: dto.validationPattern ?? null,
        description: dto.description ?? null,
        order,
      },
    });

    return this.transformField(field);
  }

  async updateField(entityId: string, fieldId: string, dto: UpdateFieldDto) {
    await this.getEntityOrThrow(entityId);
    const field = await this.getFieldOrThrow(entityId, fieldId);

    const data: FieldDefUpdateInput = {};
    if (dto.label !== undefined) data.label = dto.label;
    if (dto.isRequired !== undefined) data.isRequired = dto.isRequired;
    if (dto.isUnique !== undefined) data.isUnique = dto.isUnique;
    if (dto.isSearchable !== undefined) data.isSearchable = dto.isSearchable;
    if (dto.isAudited !== undefined) data.isAudited = dto.isAudited;
    if (dto.defaultValue !== undefined) data.defaultValue = toJsonString(dto.defaultValue);
    if (dto.options !== undefined) {
      // 保留系统字段标记
      const existing = fromJsonString<FieldOptions>(field.options, {} as FieldOptions);
      const incoming = (dto.options as FieldOptions) ?? {};
      data.options = toJsonString({ ...existing, ...incoming });
    }
    if (dto.maxLength !== undefined) data.maxLength = dto.maxLength;
    if (dto.minLength !== undefined) data.minLength = dto.minLength;
    if (dto.validationPattern !== undefined) data.validationPattern = dto.validationPattern;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.order !== undefined) data.order = dto.order;

    const updated = await this.prisma.fieldDef.update({
      where: { id: fieldId },
      data,
    });
    return this.transformField(updated);
  }

  async deleteField(entityId: string, fieldId: string) {
    await this.getEntityOrThrow(entityId);
    const field = await this.getFieldOrThrow(entityId, fieldId);
    await this.prisma.$transaction(async (tx: any) => {
      await tx.fieldDef.delete({ where: { id: fieldId } });

      // 移除所有记录中该字段的值
      const records = await tx.record.findMany({
        where: { entityId, deletedAt: null },
        select: { id: true, data: true },
      });
      for (const record of records) {
        const data = fromJsonString<Record<string, unknown>>(record.data, {});
        if (field.name in data) {
          const { [field.name]: _removed, ...rest } = data;
          await tx.record.update({
            where: { id: record.id },
            data: { data: toJsonString(rest) },
          });
        }
      }
    });

    return { success: true, message: `字段 '${field.name}' 已删除` };
  }

  async reorderFields(entityId: string, dto: ReorderFieldsDto) {
    await this.getEntityOrThrow(entityId);
    let items: Array<{ id: string; order: number }>;
    if (dto.items && dto.items.length > 0) {
      items = dto.items;
    } else if (dto.fieldIds && dto.fieldIds.length > 0) {
      items = dto.fieldIds.map((id, index) => ({ id, order: index }));
    } else {
      return [];
    }

    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.fieldDef.updateMany({
          where: { id: item.id, entityId },
          data: { order: item.order },
        }),
      ),
    );

    const fields = await this.prisma.fieldDef.findMany({
      where: { entityId },
      orderBy: { order: 'asc' },
    });
    return fields.map((f) => this.transformField(f));
  }
async findLayouts(entityId: string) {
    await this.getEntityOrThrow(entityId);
    const layouts = await this.prisma.layoutDef.findMany({
      where: { entityId },
      orderBy: [{ type: 'asc' }, { isDefault: 'desc' }],
    });
    return layouts.map((l) => this.transformLayout(l as any));
  }

  async createLayout(entityId: string, dto: CreateLayoutDto) {
    const entity = await this.getEntityOrThrow(entityId);

    if (!LAYOUT_TYPES.includes(dto.type as (typeof LAYOUT_TYPES)[number])) {
      throw new BadRequestException(`不支持的布局类型: ${dto.type}`);
    }

    // 校验同类型同名称唯一
    const dup = await this.prisma.layoutDef.findUnique({
      where: { entityId_type_name: { entityId, type: dto.type, name: dto.name } },
      select: { id: true },
    });
    if (dup) {
      throw new ConflictException(`布局 '${dto.name}' (${dto.type}) 已存在`);
    }

    return this.prisma.$transaction(async (tx: any) => {
      // 若设为默认, 先清除同类型的其他默认
      if (dto.isDefault) {
        await tx.layoutDef.updateMany({
          where: { entityId, type: dto.type, isDefault: true },
          data: { isDefault: false },
        });
      }
      const layout = await tx.layoutDef.create({
        data: {
          entityId: entity.id,
          type: dto.type,
          name: dto.name,
          panels: toJsonString(dto.panels),
          sidebar: dto.sidebar == null ? null : toJsonString(dto.sidebar),
          isDefault: dto.isDefault ?? false,
        },
      });
      return this.transformLayout(layout as any);
    });
  }

  async updateLayout(entityId: string, layoutId: string, dto: UpdateLayoutDto) {
    await this.getEntityOrThrow(entityId);
    const layout = await this.getLayoutOrThrow(entityId, layoutId);

    if (dto.type && !LAYOUT_TYPES.includes(dto.type as (typeof LAYOUT_TYPES)[number])) {
      throw new BadRequestException(`不支持的布局类型: ${dto.type}`);
    }

    // 校验类型/名称唯一性
    const newType = dto.type ?? layout.type;
    const newName = dto.name ?? layout.name;
    if (newType !== layout.type || newName !== layout.name) {
      const dup = await this.prisma.layoutDef.findUnique({
        where: { entityId_type_name: { entityId, type: newType, name: newName } },
        select: { id: true },
      });
      if (dup && dup.id !== layoutId) {
        throw new ConflictException(`布局 '${newName}' (${newType}) 已存在`);
      }
    }

    return this.prisma.$transaction(async (tx: any) => {
      // 若设为默认, 先清除同类型的其他默认
      if (dto.isDefault) {
        await tx.layoutDef.updateMany({
          where: { entityId, type: newType, isDefault: true, id: { not: layoutId } },
          data: { isDefault: false },
        });
      }
      const data: LayoutDefUpdateInput = {};
      if (dto.type !== undefined) data.type = dto.type;
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.panels !== undefined) data.panels = toJsonString(dto.panels);
      if (dto.sidebar !== undefined) {
        data.sidebar = dto.sidebar == null ? null : toJsonString(dto.sidebar);
      }
      if (dto.isDefault !== undefined) data.isDefault = dto.isDefault;
      const updated = await tx.layoutDef.update({ where: { id: layoutId }, data });
      return this.transformLayout(updated as any);
    });
  }

  async deleteLayout(entityId: string, layoutId: string) {
    await this.getEntityOrThrow(entityId);
    await this.getLayoutOrThrow(entityId, layoutId);

    await this.prisma.layoutDef.delete({ where: { id: layoutId } });
    return { success: true, message: '布局已删除' };
  }

  async setDefaultLayout(entityId: string, layoutId: string) {
    await this.getEntityOrThrow(entityId);
    const existing = await this.getLayoutOrThrow(entityId, layoutId);

    await this.prisma.$transaction(async (tx: any) => {
      await tx.layoutDef.updateMany({
        where: { entityId, type: existing.type, isDefault: true, id: { not: layoutId } },
        data: { isDefault: false },
      });
      await tx.layoutDef.update({
        where: { id: layoutId },
        data: { isDefault: true },
      });
    });

    const updated = await this.prisma.layoutDef.findUnique({ where: { id: layoutId } });
    return updated ? this.transformLayout(updated as any) : null;
  }
  private transformField(field: {
    id: string;
    entityId: string;
    name: string;
    label: string;
    type: string;
    isRequired: boolean;
    isUnique: boolean;
    isSearchable: boolean;
    isAudited: boolean;
    defaultValue: unknown;
    options: unknown;
    maxLength: number | null;
    minLength: number | null;
    validationPattern: string | null;
    description: string | null;
    order: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      ...field,
      defaultValue: fromJsonString<unknown>(field.defaultValue as string | null, null),
      options: fromJsonString<FieldOptions>(field.options as string | null, {}),
    };
  }
  private transformLayout(layout: {
    id: string;
    entityId: string;
    type: string;
    name: string;
    panels: unknown;
    sidebar: unknown;
    isDefault: boolean;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      ...layout,
      panels: fromJsonString<unknown>(layout.panels as string | null, []),
      sidebar: fromJsonString<unknown>(layout.sidebar as string | null, undefined),
    };
  }
  private transformEntity(entity: {
    id: string;
    name: string;
    label: string;
    labelSingular: string | null;
    labelPlural: string | null;
    description: string | null;
    icon: string | null;
    color: string | null;
    options: string | null;
    isSystem: boolean;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    fields?: Array<Record<string, unknown>>;
    layouts?: Array<Record<string, unknown>>;
  }) {
    return {
      ...entity,
      options: fromJsonString<EntityOptions>(entity.options as string | null, {}),
      fields: (entity.fields ?? []).map((f) => this.transformField(f as any)),
      layouts: (entity.layouts ?? []).map((l) => this.transformLayout(l as any)),
    };
  }

  private hasFullEntityMetadataAccess(user: AuthenticatedUser): boolean {
    if (user.roles.includes('admin')) return true;
    return user.permissions.some(
      (permission) =>
        permission.entity === '*'
        || (
          ['Entity', 'Role', 'Workflow'].includes(permission.entity)
          && ['read', 'create', 'update', '*'].includes(permission.action)
        ),
    );
  }

  private canAccessEntityMetadata(
    user: AuthenticatedUser,
    entityName: string,
  ): boolean {
    if (this.hasFullEntityMetadataAccess(user)) return true;
    return user.permissions.some(
      (permission) => permission.entity === entityName,
    );
  }

  private async getEntityOrThrow(id: string) {
    const entity = await this.prisma.entityDef.findUnique({ where: { id } });
    if (!entity) {
      throw new NotFoundException('实体不存在');
    }
    return entity;
  }

  private async getFieldOrThrow(entityId: string, fieldId: string) {
    const field = await this.prisma.fieldDef.findFirst({
      where: { id: fieldId, entityId },
    });
    if (!field) {
      throw new NotFoundException('字段不存在');
    }
    return field;
  }

  private async getLayoutOrThrow(entityId: string, layoutId: string) {
    const layout = await this.prisma.layoutDef.findFirst({
      where: { id: layoutId, entityId },
    });
    if (!layout) {
      throw new NotFoundException('布局不存在');
    }
    return layout;
  }
}
