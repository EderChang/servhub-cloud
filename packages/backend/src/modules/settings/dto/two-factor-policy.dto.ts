import { IsArray, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const TWO_FACTOR_MODES = ['disabled', 'optional', 'required'] as const;
export type TwoFactorMode = (typeof TWO_FACTOR_MODES)[number];

/** 两步验证策略：管理员决定是否启用、对哪些角色强制，以及验证码有效期与失败次数上限 */
export class TwoFactorPolicyDto {
  /** disabled=整体关闭；optional=允许员工自行开启；required=按角色强制 */
  @IsIn(TWO_FACTOR_MODES as unknown as string[])
  mode!: TwoFactorMode;

  /** mode=required 时生效：这些角色的账号必须完成两步验证才能登录 */
  @IsArray()
  @IsString({ each: true })
  enforcedRoles!: string[];

  /** 邮箱验证码有效期（分钟） */
  @IsInt()
  @Min(1)
  @Max(30)
  emailCodeTtlMinutes!: number;

  /** 单次挑战允许的错误次数，超过即作废，需重新登录 */
  @IsInt()
  @Min(3)
  @Max(10)
  maxAttempts!: number;

  /** 是否允许使用邮箱验证码作为第二种方式（需先配置 SMTP） */
  @IsOptional()
  emailEnabled?: boolean;
}
