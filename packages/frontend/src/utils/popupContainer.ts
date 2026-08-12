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
  Object.assign(root.style, {
    position: 'fixed',
    inset: '0',
    width: '0',
    height: '0',
    pointerEvents: 'none',
    zIndex: '9999',
  });
  document.body.appendChild(root);
  return root;
}
