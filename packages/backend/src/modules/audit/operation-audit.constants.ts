/**
 * 全局操作审计动作：在「员工操作日志」中与考勤行为（page_view / check_in …）同表展示。
 * 说明：attendance 动作由前端页面上报与签到签退写入；以下全局动作由后端 HTTP 拦截器自动记录。
 */
export const GLOBAL_AUDIT_ACTIONS = [
  'api_create', // 新增 / 创建
  'api_update', // 修改 / 更新
  'api_delete', // 删除
  'api_action', // 其它业务动作：审批、同步、生成、执行、启停、导入等
  'api_export', // 导出 / 下载
  'api_read', // 查询 / 查看（读取类接口，已排除轮询/心跳等高频噪声）
  'login', // 登录（含两步验证通过）
  'logout', // 退出登录
] as const;

export type GlobalAuditAction = (typeof GLOBAL_AUDIT_ACTIONS)[number];
