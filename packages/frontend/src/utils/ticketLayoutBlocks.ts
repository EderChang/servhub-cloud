export const TICKET_DETAIL_BLOCKS = {
  attachments: '__ticket_attachments',
  activityFeed: '__ticket_activity_feed',
} as const;

export const TICKET_DETAIL_BLOCK_LABELS: Record<string, string> = {
  [TICKET_DETAIL_BLOCKS.attachments]: '附件',
  [TICKET_DETAIL_BLOCKS.activityFeed]: '处理动态',
};

export function isTicketDetailBlock(value: string) {
  return Object.prototype.hasOwnProperty.call(TICKET_DETAIL_BLOCK_LABELS, value);
}
