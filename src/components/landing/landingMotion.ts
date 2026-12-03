import { useEffect, useLayoutEffect, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { prefersReducedMotion } from '../../hooks/useReducedMotion';

export const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Typed helper for inline CSS custom properties. */
export const cssVars = (vars: Record<string, string | number>) => vars as CSSProperties;

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

/** Perspective used when the page swings aside for the side account form. */
export const SIDE_DEPTH_PX = 1600;

/**
 * Scale that keeps the whole page width left of the side form after it is inset by 1rem and swung back by `tilt`
 * degrees around its left edge. The panel width mirrors `.auth-stage[data-layout='side'] .auth-panel`.
 */
export function sideFit(width: number, rem: number, tilt: number): number {
  const panel = Math.min(Math.max(22 * rem, .43 * width), 30 * rem);
  const room = Math.max(width - panel - 3 * rem, .25 * width);
  const angle = tilt * Math.PI / 180;
  return Math.min(1, room * SIDE_DEPTH_PX / (width * (SIDE_DEPTH_PX * Math.cos(angle) - room * Math.sin(angle))));
}

/**
 * Feeds smoothed pointer, device-tilt and scroll values to CSS as custom properties
 * (`--vx`, `--vy` in -1..1, `--hp` hero scroll 0..1, `--pp` page scroll 0..1).
 * Values go straight to the DOM, never through React state, and the frame loop sleeps
 * as soon as everything has settled.
 */
export function useLandingMotion(root: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const hero = el.querySelector<HTMLElement>('.lp-hero');
    const target = { x: 0, y: 0 };
    const now = { x: 0, y: 0, hp: 0, pp: 0 };
    let frame = 0;
    let last = 0;

    const step = (time: number) => {
      frame = 0;
      const ease = 1 - Math.exp(-Math.min(64, time - last || 16) / 105);
      last = time;
      const scrollMax = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const heroTarget = clamp(window.scrollY / Math.max(1, hero?.offsetHeight ?? window.innerHeight));
      const pageTarget = clamp(window.scrollY / scrollMax);
      now.x += (target.x - now.x) * ease;
      now.y += (target.y - now.y) * ease;
      now.hp += (heroTarget - now.hp) * ease;
      now.pp += (pageTarget - now.pp) * ease;
      el.style.setProperty('--vx', now.x.toFixed(4));
      el.style.setProperty('--vy', now.y.toFixed(4));
      el.style.setProperty('--hp', now.hp.toFixed(4));
      el.style.setProperty('--pp', now.pp.toFixed(4));
      const settled = Math.abs(target.x - now.x) + Math.abs(target.y - now.y) + Math.abs(heroTarget - now.hp)
        + Math.abs(pageTarget - now.pp) < 0.0006;
      if (!settled) frame = requestAnimationFrame(step);
    };
    const wake = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      target.x = clamp((event.clientX / window.innerWidth) * 2 - 1, -1, 1);
      target.y = clamp((event.clientY / window.innerHeight) * 2 - 1, -1, 1);
      wake();
    };
    const onLeave = () => { target.x = 0; target.y = 0; wake(); };
    const onScroll = () => {
      el.toggleAttribute('data-scrolled', window.scrollY > 8);
      wake();
    };
    // Phones tilt the scene with the device; iOS needs a permission prompt, so it keeps scroll motion only.
    const tiltable = window.matchMedia?.('(pointer: coarse)').matches && 'DeviceOrientationEvent' in window
      && typeof (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission !== 'function';
    const onTilt = (event: DeviceOrientationEvent) => {
      if (event.gamma === null || event.beta === null) return;
      target.x = clamp(event.gamma / 28, -1, 1);
      target.y = clamp((event.beta - 50) / 28, -1, 1);
      wake();
    };

    onScroll();
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', wake, { passive: true });
    window.addEventListener('blur', onLeave);
    document.documentElement.addEventListener('mouseleave', onLeave);
    if (tiltable) window.addEventListener('deviceorientation', onTilt, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', wake);
      window.removeEventListener('blur', onLeave);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      if (tiltable) window.removeEventListener('deviceorientation', onTilt);
    };
  }, [root, enabled]);
}

/**
 * Drag-to-spin for the hero scene: dragging turns the stack (`--yaw`, degrees) and pressing squeezes it
 * (`--press`). Releasing lets a spring carry it home. Taps trigger a one-off burst animation.
 */
export function useSpin(scene: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const el = scene.current;
    if (!el || !enabled) return;
    let yaw = 0;
    let velocity = 0;
    let press = 0;
    let pressTarget = 0;
    let dragging = false;
    let pointerId = -1;
    let lastX = 0;
    let lastTime = 0;
    let travelled = 0;
    let downTime = 0;
    let frame = 0;
    let last = 0;

    const write = () => {
      el.style.setProperty('--yaw', yaw.toFixed(2));
      el.style.setProperty('--press', press.toFixed(3));
    };
    const step = (time: number) => {
      frame = 0;
      const dt = Math.min(0.05, (time - last) / 1000 || 0.016);
      last = time;
      if (!dragging) {
        velocity += (-16 * yaw - 3.6 * velocity) * dt;
        yaw += velocity * dt;
      }
      press += (pressTarget - press) * (1 - Math.exp(-dt * 14));
      write();
      const resting = !dragging && Math.abs(yaw) < 0.05 && Math.abs(velocity) < 0.05 && Math.abs(press - pressTarget) < 0.002;
      if (resting) { yaw = 0; velocity = 0; write(); return; }
      frame = requestAnimationFrame(step);
    };
    const wake = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    const burst = () => {
      el.classList.remove('is-burst');
      void el.offsetWidth;
      el.classList.add('is-burst');
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || dragging) return;
      dragging = true;
      pointerId = event.pointerId;
      lastX = event.clientX;
      lastTime = event.timeStamp;
      travelled = 0;
      downTime = event.timeStamp;
      velocity = 0;
      pressTarget = 1;
      el.dataset.drag = 'true';
      el.setPointerCapture?.(pointerId);
      wake();
    };
    const move = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== pointerId) return;
      const dx = event.clientX - lastX;
      const dt = Math.max(1, event.timeStamp - lastTime) / 1000;
      lastX = event.clientX;
      lastTime = event.timeStamp;
      travelled += Math.abs(dx);
      yaw += dx * 0.55;
      velocity = clamp(velocity * 0.6 + (dx * 0.55 / dt) * 0.4, -1100, 1100);
    };
    const up = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== pointerId) return;
      dragging = false;
      pressTarget = 0;
      delete el.dataset.drag;
      yaw = ((yaw + 180) % 360 + 360) % 360 - 180;
      if (event.type === 'pointerup' && travelled < 6 && event.timeStamp - downTime < 350) burst();
      wake();
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.style.removeProperty('--yaw');
      el.style.removeProperty('--press');
      delete el.dataset.drag;
    };
  }, [scene, enabled]);
}

/** Marks `[data-reveal]` blocks as they scroll into view; content stays visible without JS or with reduced motion. */
export function useReveal(root: RefObject<HTMLElement | null>, enabled: boolean) {
  useIsoLayoutEffect(() => {
    const el = root.current;
    if (!el || !enabled || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    el.dataset.motion = 'on';
    el.querySelectorAll('[data-reveal]').forEach(target => observer.observe(target));
    return () => {
      observer.disconnect();
      delete el.dataset.motion;
      el.querySelectorAll('[data-reveal]').forEach(target => target.classList.remove('is-in'));
    };
  }, [root, enabled]);
}

/**
 * Scroll-driven chapters for the sticky showcase: `--chapter` (fractional index) is written to `root`
 * and `onActive` receives the nearest chapter. The focus line is the viewport centre, or on compact
 * layouts the middle of the space left below the sticky device.
 */
export function useChapters(root: RefObject<HTMLElement | null>, onActive: (index: number) => void, enabled: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const steps: HTMLElement[] = Array.from(el.querySelectorAll<HTMLElement>('.lp-step'));
    const sticky = el.querySelector<HTMLElement>('.lp-sticky');
    if (steps.length < 2) return;
    let frame = 0;
    let shown = -1;

    const measure = () => {
      frame = 0;
      const compact = window.matchMedia('(max-width: 900px)').matches;
      const stuck = sticky?.getBoundingClientRect();
      const focus = compact && stuck ? (stuck.bottom + window.innerHeight) / 2 : window.innerHeight / 2;
      const centers = steps.map(step => {
        const box = step.getBoundingClientRect();
        return box.top + box.height / 2;
      });
      let chapter = 0;
      if (focus >= centers[centers.length - 1]) chapter = steps.length - 1;
      else if (focus > centers[0]) {
        const next = centers.findIndex(center => center > focus);
        chapter = next - 1 + (focus - centers[next - 1]) / (centers[next] - centers[next - 1]);
      }
      el.style.setProperty('--chapter', chapter.toFixed(3));
      const index = Math.round(chapter);
      if (index !== shown) { shown = index; onActive(index); }
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(measure); };

    measure();
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [root, onActive, enabled]);
}

/** Pointer tilt and spotlight for a card: writes `--rx`, `--ry`, `--mx`, `--my` while a mouse hovers it. */
export function tiltHandlers(strength = 7) {
  return {
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse') return;
      const box = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width;
      const y = (event.clientY - box.top) / box.height;
      const style = event.currentTarget.style;
      style.setProperty('--ry', `${((x - 0.5) * strength * 2).toFixed(2)}deg`);
      style.setProperty('--rx', `${((0.5 - y) * strength * 2).toFixed(2)}deg`);
      style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
    },
    onPointerLeave(event: ReactPointerEvent<HTMLElement>) {
      const style = event.currentTarget.style;
      style.setProperty('--rx', '0deg');
      style.setProperty('--ry', '0deg');
    },
  };
}

/** Magnetic pull for buttons: the element leans toward a mouse pointer that is close by. */
export const magneticHandlers = {
  onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse') return;
    const box = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - (box.left + box.width / 2)) / box.width;
    const dy = (event.clientY - (box.top + box.height / 2)) / box.height;
    event.currentTarget.style.setProperty('--tx', `${(dx * 7).toFixed(1)}px`);
    event.currentTarget.style.setProperty('--ty', `${(dy * 6).toFixed(1)}px`);
  },
  onPointerLeave(event: ReactPointerEvent<HTMLElement>) {
    event.currentTarget.style.setProperty('--tx', '0px');
    event.currentTarget.style.setProperty('--ty', '0px');
  },
};
