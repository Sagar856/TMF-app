export type ResolvedTheme = 'light' | 'dark';

interface Point { x: number; y: number }

interface ViewTransitionLike { finished: Promise<unknown> }

interface ThemeDocument {
  documentElement: HTMLElement;
  activeElement: Element | null;
  body: HTMLElement | null;
  visibilityState?: DocumentVisibilityState;
  startViewTransition?: (update: () => void) => ViewTransitionLike;
  defaultView: { innerWidth: number; innerHeight: number } | null;
}

let pendingOrigin: Point | null = null;
let activeShift = 0;

/** Remembers where a theme control was pressed so the next theme change spreads from it. */
export function markThemeOrigin(element: Element | null | undefined): void {
  pendingOrigin = centerOf(element);
}

function centerOf(element: Element | null | undefined): Point | null {
  if (!element || typeof element.getBoundingClientRect !== 'function') return null;
  const rect = element.getBoundingClientRect();
  if (!rect.width && !rect.height) return null;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export function applyThemeClass(root: HTMLElement, theme: ResolvedTheme): void {
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme !== 'light');
}

/** Distance from the origin to the farthest viewport corner. */
export function themeRevealRadius({ x, y }: Point, width: number, height: number): number {
  return Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)));
}

/**
 * Switches the theme class. When the browser supports View Transitions and motion is allowed,
 * the new theme spreads from the pressed control: a soft-edged light bloom for light mode and a
 * dimming dusk for dark mode (`index.css`). Otherwise the class changes immediately.
 */
export function transitionTheme(doc: ThemeDocument, theme: ResolvedTheme, reducedMotion: boolean): void {
  const root = doc.documentElement;
  const origin = pendingOrigin;
  pendingOrigin = null;
  const view = doc.defaultView;
  if (reducedMotion || !doc.startViewTransition || !view || doc.visibilityState === 'hidden') {
    applyThemeClass(root, theme);
    return;
  }
  const focused = doc.activeElement !== doc.body ? centerOf(doc.activeElement) : null;
  const point = origin ?? focused ?? { x: view.innerWidth - 32, y: 32 };
  root.style.setProperty('--theme-x', `${Math.round(point.x)}px`);
  root.style.setProperty('--theme-y', `${Math.round(point.y)}px`);
  root.style.setProperty('--theme-max', `${themeRevealRadius(point, view.innerWidth, view.innerHeight)}px`);
  root.dataset.themeShift = theme;
  const shift = ++activeShift;
  try {
    const transition = doc.startViewTransition(() => applyThemeClass(root, theme));
    transition.finished.catch(() => undefined).finally(() => {
      if (shift === activeShift) delete root.dataset.themeShift;
    });
  } catch {
    delete root.dataset.themeShift;
    applyThemeClass(root, theme);
  }
}
