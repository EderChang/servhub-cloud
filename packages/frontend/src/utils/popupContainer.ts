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
  document.body.appendChild(root);
  return root;
}
