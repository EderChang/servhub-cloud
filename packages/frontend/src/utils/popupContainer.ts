const POPUP_ROOT_ID = 'servhub-popup-root';

/**
 * Keep Ant Design popups out of the app's scrollable layout containers.
 *
 * 根因: sticky / overflow / transform 等祖先 CSS 属性会干扰 Ant Design
 *       Select / DatePicker 等弹层的定位与命中测试，Windows 浏览器尤甚。
 *
 * 策略: 直接把弹层挂到 document.body（Ant Design 默认行为），
 *       让弹层脱离任何祖先的层叠上下文、overflow 和 sticky 限制，
 *       从根本上解决弹层定位错误、点击穿透、无法关闭等问题。
 */
export function getServhubPopupContainer(): HTMLElement {
  return document.body;
}
