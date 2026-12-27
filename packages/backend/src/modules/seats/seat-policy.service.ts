import { Injectable } from '@nestjs/common';
import { LicenseService } from '../license/license.service';

/**
 * 账号数量准入策略：只受实例授权（LicenseService 的授权席位上限）约束。
 *
 * 说明（2026-12 调整）：租户订阅（TenantSubscription.seatsLimit）不再参与
 * 账号数量限制，也不在任何界面展示；租户订阅仅控制套餐、模块与到期时间。
 *
 * 计数口径统一为「有效账号」= status=active 且未删除；停用即释放授权席位。
 * 所有会新增有效坐席的入口都走这里：普通建号、HRMS 开通员工账号、停用账号恢复。
 */
@Injectable()
export class SeatPolicyService {
  constructor(private readonly licenseService: LicenseService) {}

  /** 本地开发/测试：显式 LICENSE_BYPASS=true 且非生产环境时不做授权席位校验 */
  private licenseEnforced(): boolean {
    return !(process.env.NODE_ENV !== 'production' && process.env.LICENSE_BYPASS === 'true');
  }

  /** 新建账号前调用：仅校验实例授权席位上限 */
  async assertCanCreateAccount(): Promise<void> {
    if (this.licenseEnforced()) await this.licenseService.assertAccountCapacity();
  }

  /**
   * 停用账号恢复为 active 前调用：仅校验实例授权席位上限。
   * 参数保留用于兼容调用方签名，不再读取租户订阅席位。
   */
  async assertCanActivateAccount(_tenantId?: string, _userId?: string): Promise<void> {
    if (this.licenseEnforced()) await this.licenseService.assertAccountCapacity();
  }
}
