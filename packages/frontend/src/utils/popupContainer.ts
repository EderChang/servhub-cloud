const POPUP_ROOT_ID = 'servhub-popup-root';

/**
 * Keep Ant Design popups out of the app's scrollable layout containers.
 * Windows uses a width-consuming scrollbar, so allowing a Select dropdown to
 * participate in a content area's overflow calculation can cause the page to
 * resize repeatedly while the dropdown is being positioned.
 */
export function getServhubPopupContainer(): HTMLElement {
  let root = document.getElementById(POPUP_ROOT_ID);
  if (root) return root;

  root = document.createElement('div');
  root.id = POPUP_ROOT_ID;
  // 确保全局容器始终位于 body 最顶层，不受祖先 overflow / sticky / z-index 栈影响
  // 不能设 pointerEvents:none — Ant Design 的 .ant-select-dropdown 未显式设
  // pointerEvents:auto，部分 Windows 浏览器会因此阻止下拉菜单接收点击
  Object.assign(root.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '0',
    height: '0',
    overflow: 'visible',
    zIndex: '9999',
  });
  document.body.appendChild(root);
  return root;
}
