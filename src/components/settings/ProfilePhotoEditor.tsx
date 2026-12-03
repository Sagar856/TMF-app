import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';
import { centeredCrop, createProfileThumbnail, drawProfileCrop, moveProfileCrop, type CropPoint } from '../../utils/profilePhoto';

interface ProfilePhotoEditorProps {
  source: string;
  onApply: (photo: string) => void;
  onClose: () => void;
}

function cropPoint(canvas: HTMLCanvasElement, { clientX, clientY }: { clientX: number; clientY: number }): CropPoint {
  const box = canvas.getBoundingClientRect();
  return { x: (clientX - box.left) / box.width - 0.5, y: (clientY - box.top) / box.height - 0.5 };
}

function gesture(points: Map<number, CropPoint>) {
  const [a, b] = points.values();
  if (!b) return { center: a, distance: 0 };
  return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(a.x - b.x, a.y - b.y) };
}

export function ProfilePhotoEditor({ source, onApply, onClose }: ProfilePhotoEditorProps) {
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: true, onClose });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState(centeredCrop);
  const points = useRef(new Map<number, CropPoint>());
  const tap = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastTap = useRef<typeof tap.current>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setImage(null);
    setCrop(centeredCrop);
    points.current.clear();
    const next = new Image();
    next.onload = () => { if (active) setImage(next); };
    next.onerror = () => { if (active) setError('Could not read this image. Please choose another file.'); };
    next.src = source;
    return () => { active = false; };
  }, [source]);

  useEffect(() => {
    if (!image || !canvasRef.current) return;
    try {
      drawProfileCrop(canvasRef.current, image, crop);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not preview your photo.');
    }
  }, [image, crop]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = cropPoint(canvas, event);
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
      setCrop(c => moveProfileCrop(image, c, anchor, anchor, Math.exp(-pixels * 0.002)));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [image]);

  const rotate = () => setCrop(c => ({ ...c, rotation: (c.rotation + 90) % 360, x: 100 - c.y, y: c.x }));

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="profile-photo-editor-title" tabIndex={-1}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl border border-line bg-surface-1 p-5 text-content-1 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="profile-photo-editor-title" className="text-base font-bold">Edit profile picture</h2>
          <button type="button" onClick={onClose} aria-label="Close photo editor" className="rounded-xl p-2"><X className="h-5 w-5" /></button>
        </div>
        <p id="photo-crop-help" className="mt-1 text-xs leading-relaxed text-content-3">
          Drag to frame your photo. Pinch or scroll to zoom; double-tap to rotate.
          With a keyboard, use arrow keys to move, + or - to zoom, R to rotate and Home to reset.
        </p>
        <div className="relative mx-auto mt-4 aspect-square w-full max-w-64">
          <canvas ref={canvasRef} width={256} height={256} tabIndex={0} role="group"
            aria-label="Profile picture crop preview" aria-describedby="photo-crop-help"
            className="block h-full w-full touch-none cursor-grab select-none rounded-2xl bg-surface-2 outline-offset-2 focus-visible:outline-2 active:cursor-grabbing"
            onPointerDown={event => {
              if (!image || event.button !== 0 || points.current.size >= 2) return;
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              points.current.set(event.pointerId, cropPoint(event.currentTarget, event));
              tap.current = points.current.size === 1 ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
            }}
            onPointerMove={event => {
              if (!image || !points.current.has(event.pointerId)) return;
              if (tap.current && Math.hypot(event.clientX - tap.current.x, event.clientY - tap.current.y) > 8) tap.current = null;
              const from = gesture(points.current);
              points.current.set(event.pointerId, cropPoint(event.currentTarget, event));
              const to = gesture(points.current);
              setCrop(c => moveProfileCrop(image, c, from.center, to.center,
                from.distance > 0 && to.distance > 0 ? to.distance / from.distance : 1));
            }}
            onLostPointerCapture={event => points.current.delete(event.pointerId)}
            onPointerCancel={event => points.current.delete(event.pointerId)}
            onPointerUp={event => {
              if (!points.current.delete(event.pointerId)) return;
              const start = tap.current;
              const previous = lastTap.current;
              tap.current = null;
              lastTap.current = null;
              if (!start || event.timeStamp - start.at > 300) return;
              if (previous && start.at - previous.at < 350 && Math.hypot(start.x - previous.x, start.y - previous.y) < 20) rotate();
              else lastTap.current = start;
            }}
            onKeyDown={event => {
              if (!image || event.ctrlKey || event.metaKey || event.altKey) return;
              const step = event.shiftKey ? 0.1 : 0.025;
              const key = event.key.toLowerCase();
              const center = { x: 0, y: 0 };
              if (key === 'home') setCrop(centeredCrop);
              else if (key === 'r') rotate();
              else if (['+', '=', '-', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
                setCrop(c => moveProfileCrop(image, c, center, {
                  x: key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
                  y: key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0,
                }, key === '-' ? 1 / 1.15 : key === '+' || key === '=' ? 1.15 : 1));
              } else return;
              event.preventDefault();
            }} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-2xl border border-white/40" />
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-1 text-[10px] text-white">{Math.round(crop.zoom * 100)}%</span>
        </div>
        {error && <p role="alert" className="mt-3 text-xs text-red-500">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-line px-4 text-xs">Cancel</button>
          <button type="button" disabled={!image || Boolean(error)} onClick={() => {
            if (!image) return;
            try {
              onApply(createProfileThumbnail(image, crop));
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : 'Could not prepare your profile photo.');
            }
          }} className="min-h-11 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white disabled:opacity-50">Apply photo</button>
        </div>
      </div>
    </div>, document.body
  );
}
