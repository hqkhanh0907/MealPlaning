export function workoutKeyboard(root: () => HTMLElement | undefined): {
  reveal(): Promise<void>;
  listen(): void;
  stop(): void;
} {
  let shown = false;
  const reveal = async (): Promise<void> => {
    const page = root();
    const entry = page?.querySelector<HTMLElement>('.set-entry');
    const content = page?.querySelector<HTMLIonContentElement>('ion-content');
    if (!shown || !entry || !content) return;
    const scroll = await content.getScrollElement();
    if (!shown || page !== root() || !entry.querySelector('.set-grid input:focus')) return;
    const viewport = scroll.getBoundingClientRect(),
      form = entry.getBoundingClientRect(),
      visible = window.visualViewport;
    const top = Math.max(viewport.top, visible?.offsetTop ?? 0);
    const bottom = Math.min(
      viewport.bottom,
      visible ? visible.offsetTop + visible.height : Infinity,
    );
    const offset = form.top < top ? form.top - top : Math.max(0, form.bottom - bottom);
    if (offset) await content.scrollByPoint(0, offset, 0);
  };
  const show = (): void => {
    shown = true;
    root()?.setAttribute('data-fitness-keyboard', '');
  };
  const didShow = (): void => {
    show();
    requestAnimationFrame(() => void reveal());
  };
  const hide = (): void => {
    shown = false;
    root()?.removeAttribute('data-fitness-keyboard');
  };
  return {
    reveal,
    listen() {
      window.addEventListener('keyboardWillShow', show);
      window.addEventListener('ionKeyboardDidShow', didShow);
      window.addEventListener('ionKeyboardDidHide', hide);
    },
    stop() {
      hide();
      window.removeEventListener('keyboardWillShow', show);
      window.removeEventListener('ionKeyboardDidShow', didShow);
      window.removeEventListener('ionKeyboardDidHide', hide);
    },
  };
}
