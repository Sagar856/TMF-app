import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { CalendarDays, Calculator, ChevronLeft, ChevronRight, Delete, type LucideIcon } from 'lucide-react';
import { parseLocalDate, todayLocalISO, toLocalISODate } from '../utils/dates';
import { calculateRecordAmount } from '../utils/recordCalculator';

export type PickerState = {
  activePicker: string | null;
  setActivePicker: (label: string | null) => void;
};

function usePicker(label: string, { activePicker, setActivePicker }: PickerState) {
  const open = activePicker === label;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setActivePicker(null);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open, setActivePicker]);

  const close = () => {
    setActivePicker(null);
    trigger.current?.focus();
  };
  return { open, root, trigger, id, close, toggle: () => setActivePicker(open ? null : label) };
}

export function RecordDate({ label, value, onChange, ...picker }: PickerState & {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { open, root, trigger, id, close, toggle } = usePicker(label, picker);
  const [month, setMonth] = useState(() => parseLocalDate(value || todayLocalISO()));
  const selectedDay = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const shortDate = parseLocalDate(value || todayLocalISO()).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  useEffect(() => {
    if (open) (selectedDay.current || panel.current)?.focus({ preventScroll: true });
  }, [open]);

  function choose(date: string) {
    onChange(date);
    close();
  }

  return (
    <div ref={root}>
      <button ref={trigger} data-record-picker-trigger type="button" className="qr-chip"
        aria-label={`${label}: ${shortDate}`} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => { if (!open) setMonth(parseLocalDate(value || todayLocalISO())); toggle(); }}>
        <CalendarDays aria-hidden="true" /> {shortDate}
      </button>
      {open && (
        <div ref={panel} tabIndex={-1} id={id} role="group" aria-label={label} className="qr-calendar">
          <div className="qr-calendar-head">
            <button type="button" className="qr-icon" aria-label="Previous month" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft /></button>
            <div aria-live="polite">
              <small>{label}</small>
              <strong>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
            </div>
            <button type="button" className="qr-icon" aria-label="Next month" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight /></button>
          </div>
          <div className="qr-calendar-grid">
            {Array.from({ length: 7 }, (_, index) => (
              <span key={index} aria-hidden="true">{new Date(2024, 0, 7 + index).toLocaleDateString(undefined, { weekday: 'short' })}</span>
            ))}
            {Array.from({ length: firstDay }, (_, index) => <span key={`blank-${index}`} />)}
            {Array.from({ length: days }, (_, index) => {
              const date = toLocalISODate(new Date(year, monthIndex, index + 1));
              const selected = date === value;
              return <button key={date} ref={selected ? selectedDay : undefined} type="button"
                aria-label={date} aria-pressed={selected} onClick={() => choose(date)}>{index + 1}</button>;
            })}
          </div>
          <div className="qr-calendar-actions">
            <button type="button" className="qr-chip" onClick={() => choose(todayLocalISO())}>Today</button>
            <input type="date" aria-label={`Enter ${label.toLowerCase()}`} value={value}
              onChange={(event) => {
                if (!event.target.value) return;
                onChange(event.target.value);
                setMonth(parseLocalDate(event.target.value));
              }} />
            <button type="button" className="qr-chip" onClick={close}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

export type RecordOption<T extends string = string> = {
  value: T;
  label: string;
  detail?: string;
  icon: LucideIcon;
};

const typeCopies = [0, 1, 2, 3, 4];
const middleTypeCopy = 2;

function typeCenter(row: HTMLDivElement, index: number) {
  const item = row.children[index].getBoundingClientRect();
  const viewport = row.getBoundingClientRect();
  return item.left + item.width / 2 - viewport.left - row.clientLeft - row.clientWidth / 2;
}

export function RecordTypeRow<T extends string>({ options, value, onChange }: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const selected = useRef(value);
  const settle = useRef<number | undefined>(undefined);
  // Absolute item position a programmatic smooth scroll is heading to.
  const target = useRef<number | null>(null);
  const count = options.length;
  const copies = count > 1 ? typeCopies : [0];
  const middle = count > 1 ? middleTypeCopy * count : 0;
  const active = options.indexOf(value);

  function center(element: HTMLDivElement, index: number) {
    element.scrollLeft += typeCenter(element, index);
  }

  useLayoutEffect(() => {
    const element = row.current;
    if (!element || !count) return;
    const align = () => center(element, middle + Math.max(0, options.indexOf(selected.current)));
    align();
    const observer = new ResizeObserver(align);
    observer.observe(element);
    observer.observe(element.children[middle]);
    return () => {
      observer.disconnect();
      window.clearTimeout(settle.current);
    };
  }, [options, middle, count]);

  useLayoutEffect(() => {
    if (selected.current === value) return;
    selected.current = value;
    window.clearTimeout(settle.current);
    if (row.current && active >= 0) center(row.current, middle + active);
  }, [value, active, middle]);

  useEffect(() => {
    const element = row.current;
    if (!element || count < 2) return;
    const scroll = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
      event.preventDefault();
      element.scrollLeft += event.deltaY * unit;
    };
    element.addEventListener('wheel', scroll, { passive: false });
    return () => element.removeEventListener('wheel', scroll);
  }, [count]);

  function select(index: number) {
    const next = options[index];
    if (next === selected.current) return;
    selected.current = next;
    onChange(next);
  }

  function nearestPosition(element: HTMLDivElement) {
    const start = typeCenter(element, 0);
    const step = typeCenter(element, 1) - start;
    if (step <= 0) return null;
    return Math.min(element.children.length - 1, Math.max(0, Math.round(-start / step)));
  }

  function finishGlide(element: HTMLDivElement) {
    if (target.current === null) return;
    const index = target.current % count;
    target.current = null;
    window.clearTimeout(settle.current);
    // The copies are identical, so jumping back to the middle copy is invisible.
    center(element, middle + index);
  }

  function trackScroll(element: HTMLDivElement) {
    if (count < 2) return;
    if (target.current !== null) {
      if (Math.abs(typeCenter(element, target.current)) <= 1) finishGlide(element);
      return;
    }
    const nearest = nearestPosition(element);
    if (nearest === null) return;
    const index = nearest % count;
    select(index);
    // Rebase at the ends without changing the visible items or the fractional offset.
    if (nearest < count || nearest >= element.children.length - count) {
      element.scrollLeft += typeCenter(element, middle + index) - typeCenter(element, nearest);
    }
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      if (Math.abs(typeCenter(element, middle + index)) > 1) center(element, middle + index);
    }, 140);
  }

  function choose(index: number, position = middle + index) {
    const element = row.current;
    if (!element) return;
    window.clearTimeout(settle.current);
    const distance = typeCenter(element, position);
    if (Math.abs(distance) <= 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      target.current = null;
      center(element, middle + index);
    } else {
      target.current = position;
      element.scrollBy({ left: distance, behavior: 'smooth' });
      settle.current = window.setTimeout(() => finishGlide(element), 650);
    }
    const button = element.children[middle + index];
    if (button instanceof HTMLButtonElement) button.focus({ preventScroll: true });
    select(index);
  }

  return (
    <div className="qr-type-rail">
    <span className="qr-type-pill" aria-hidden="true" />
    <div ref={row} className="qr-types qr-record-types" role="group" aria-label="Record type"
      onScroll={(event) => trackScroll(event.currentTarget)}
      onPointerDown={() => { target.current = null; }}
      onWheel={() => { target.current = null; }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (count < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        const current = target.current ?? nearestPosition(event.currentTarget) ?? middle + options.indexOf(selected.current);
        const position = current + (event.key === 'ArrowRight' ? 1 : -1);
        choose(((position % count) + count) % count, position);
      }}>
      {copies.flatMap((copy) => options.map((type, index) => {
        const original = copy * count === middle;
        const props = { className: 'qr-record-option', 'data-selected': type === value, onClick: () => choose(index, copy * count + index) };
        return original
          ? <button {...props} key={`${copy}-${type}`} type="button" aria-pressed={type === value}
              tabIndex={index === Math.max(0, active) ? 0 : -1}>{type}</button>
          : <span {...props} key={`${copy}-${type}`} aria-hidden="true">{type}</span>;
      }))}
    </div>
    </div>
  );
}

const wheelStepMs = 260;
const wheelStepPixels = 64;

export function RecordWheel<T extends string>({ label, value, options, onChange, placeholder, side = 'left', fallbackIcon, ...picker }: PickerState & {
  label: string;
  value: T;
  options: RecordOption<T>[];
  onChange: (value: T) => void;
  placeholder: string;
  side?: 'left' | 'right';
  fallbackIcon: LucideIcon;
}) {
  const { open, root, trigger, id, close, toggle } = usePicker(label, picker);
  const wheel = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; y: number; moved: boolean } | null>(null);
  const wheelGesture = useRef({ delta: 0, lastEvent: -Infinity });
  const lastStep = useRef(-Infinity);
  const suppressClick = useRef(false);
  const index = options.findIndex((option) => option.value === value);
  const current = options[index];
  const Icon = current?.icon || fallbackIcon;
  const wrap = (i: number) => ((i % options.length) + options.length) % options.length;

  function step(direction: number) {
    if (options.length) onChange(options[wrap(index < 0 ? (direction < 0 ? -1 : 0) : index + direction)].value);
  }

  useEffect(() => {
    if (!open) return;
    wheelGesture.current = { delta: 0, lastEvent: -Infinity };
    lastStep.current = -Infinity;
    pill.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const element = wheel.current;
    if (!open || !element || options.length === 0) return;
    const scroll = (event: WheelEvent) => {
      const delta = event.deltaY || event.deltaX;
      if (!delta || event.ctrlKey) return;
      event.preventDefault();
      const gesture = wheelGesture.current;
      if (event.timeStamp - gesture.lastEvent > wheelStepMs || gesture.delta * delta < 0) gesture.delta = 0;
      gesture.lastEvent = event.timeStamp;
      if (event.timeStamp - lastStep.current < wheelStepMs) return;
      gesture.delta += delta * (event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? wheelStepPixels : 1);
      if (Math.abs(gesture.delta) < wheelStepPixels) return;
      step(Math.sign(gesture.delta));
      gesture.delta = 0;
      lastStep.current = event.timeStamp;
    };
    element.addEventListener('wheel', scroll, { passive: false });
    return () => element.removeEventListener('wheel', scroll);
  }, [open, options, index, onChange]);

  function onKeyDown(event: KeyboardEvent) {
    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault();
      step(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1);
      pill.current?.focus({ preventScroll: true });
    }
  }

  function onDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const delta = active.y - event.clientY;
    if (Math.abs(delta) < 48) return;
    if (!active.moved) event.currentTarget.setPointerCapture(event.pointerId);
    active.y = event.clientY;
    active.moved = true;
    suppressClick.current = true;
    if (event.timeStamp - lastStep.current < wheelStepMs) return;
    lastStep.current = event.timeStamp;
    step(Math.sign(delta));
  }

  return (
    <div ref={root} className={`qr-picker qr-picker-${side}`}>
      <button ref={trigger} type="button" data-record-picker-trigger className="qr-picker-trigger"
        aria-expanded={open} aria-controls={open ? id : undefined} disabled={options.length === 0}
        tabIndex={open ? -1 : undefined} onClick={toggle}>
        <span className="qr-picker-icon"><Icon aria-hidden="true" /></span>
        <span className="qr-picker-text"><small>{label}</small><strong>{current?.label || placeholder}</strong>
          {current?.detail && <span className="qr-picker-detail">{current.detail}</span>}</span>
      </button>
      {open && (
        <div id={id} role="group" aria-label={`Choose ${label.toLowerCase()}`} ref={wheel}
          className="qr-wheel" onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            suppressClick.current = false;
            drag.current = { id: event.pointerId, y: event.clientY, moved: false };
          }}
          onPointerMove={onDrag}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
          onPointerLeave={() => { if (!drag.current?.moved) drag.current = null; }}
          onClickCapture={(event) => {
            if (suppressClick.current && event.detail > 0) {
              event.stopPropagation();
              suppressClick.current = false;
            }
          }}>
          <div className="qr-wheel-ring" aria-hidden="true" />
          {options.map((option, i) => {
            let offset = index < 0 ? i + 1 : i - index;
            if (index >= 0 && offset > options.length / 2) offset -= options.length;
            if (index >= 0 && offset < -options.length / 2) offset += options.length;
            const visible = offset !== 0 && Math.abs(offset) <= 2;
            const angle = Math.max(-3, Math.min(3, offset)) * Math.PI * 40 / 180;
            return <button key={option.value} type="button" className="qr-wheel-node"
              disabled={!visible} tabIndex={visible ? 0 : -1} aria-hidden={!visible}
              title={option.detail ? `${option.label} · ${option.detail}` : option.label}
              aria-label={option.detail ? `${option.label}, ${option.detail}` : option.label}
              style={{ left: 112 + (side === 'left' ? 1 : -1) * 86 * Math.cos(angle), top: 112 + 86 * Math.sin(angle) }}
              onClick={() => { onChange(option.value); pill.current?.focus({ preventScroll: true }); }}>
              <option.icon aria-hidden="true" />
            </button>;
          })}
          <button ref={pill} className="qr-wheel-pill" type="button" onClick={close}
            aria-label={`${label}: ${current?.label || placeholder}. Close selector`}>
            <span className="qr-picker-icon"><Icon aria-hidden="true" /></span>
            <span className="qr-picker-text" aria-live="polite"><strong>{current?.label || placeholder}</strong>
              {current?.detail && <span className="qr-picker-detail">{current.detail}</span>}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function RecordAmount({ badge, tone, label, currency, value, onChange, calculatorOpen, setCalculatorOpen, extra, children }: {
  badge: ReactNode;
  tone?: 'credit' | 'debit';
  label: string;
  currency: string;
  value: string;
  onChange: (value: string) => void;
  calculatorOpen: boolean;
  setCalculatorOpen: (open: boolean) => void;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const [expression, setExpression] = useState('');
  const [history, setHistory] = useState<{ text: string; value: string; label: string } | null>(null);
  const [error, setError] = useState('');
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const keypad = useRef<HTMLElement>(null);

  useEffect(() => {
    if (calculatorOpen) keypad.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [calculatorOpen]);

  function calculate(done: boolean) {
    const result = calculateRecordAmount(expression);
    if (result === null && (expression.trim() || !done)) {
      setError('Enter a complete calculation. Division by zero is not allowed.');
      return;
    }
    if (result !== null) {
      if (/[+\-*/]/.test(expression.slice(1))) setHistory({ text: `${expression} =`, value: String(result), label });
      setExpression(String(result));
    }
    if (done) {
      onChange(result === null ? '' : String(result));
      setCalculatorOpen(false);
      toggle.current?.focus({ preventScroll: true });
    }
  }

  function press(key: string) {
    setError('');
    setHistory(null);
    setExpression((current) => {
      if (key === 'Delete') return current.slice(0, -1);
      if (key === 'Clear') return '';
      if (/^[+\-*/]$/.test(key)) return (current.trim().replace(/[+\-*/]$/, '') || '0') + key;
      if (key === '.' && /\.\d*$/.test(current)) return current;
      return current === '0' && key !== '.' ? key : current + key;
    });
  }

  return <>
    <section className="qr-amount" aria-label={label}>
      <div className="qr-amount-meta">
        <span className="qr-badge" data-tone={tone}>{badge}</span>
        <button ref={toggle} type="button" className="qr-chip qr-calc-toggle" aria-expanded={calculatorOpen}
          aria-controls={calculatorOpen ? id : undefined} onClick={() => {
            if (calculatorOpen) { calculate(true); return; }
            setExpression(value.replace(/,/g, ''));
            setError('');
            setHistory(null);
            setCalculatorOpen(true);
          }}>
          <Calculator aria-hidden="true" /> Calculate
        </button>
      </div>
      <label className="qr-amount-input">
        <span aria-hidden="true">{currency}</span>
        <input type="text" inputMode={calculatorOpen ? 'none' : 'decimal'} aria-label={`${label} (${currency})`}
          value={calculatorOpen ? expression : value} placeholder="0" readOnly={calculatorOpen}
          onChange={(event) => { setHistory(null); onChange(event.target.value); }} />
      </label>
      {history && history.label === label && history.value === (calculatorOpen ? expression : value) && (
        <output className="qr-expression">{history.text}</output>
      )}
      {!calculatorOpen && extra}
    </section>
    {!calculatorOpen && children}
    {calculatorOpen && (
      <section ref={keypad} id={id} className="qr-keypad" aria-label="Calculator keypad">
        {error && <p className="qr-error" role="alert">{error}</p>}
        <div className="qr-keys">
          {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '.', '0', 'Delete', '+'].map((key) => (
            <button type="button" key={key} data-operator={/^[+\-*/]$/.test(key) || undefined}
              aria-label={key === 'Delete' ? 'Backspace' : undefined} onClick={() => press(key)}>
              {key === 'Delete' ? <Delete aria-hidden="true" /> : key === '/' ? '÷' : key === '*' ? '×' : key}
            </button>
          ))}
        </div>
        <div className="qr-key-actions">
          <button type="button" onClick={() => press('Clear')}>Clear</button>
          <button type="button" aria-label="Equals" onClick={() => calculate(false)}>=</button>
          <button type="button" className="qr-save" onClick={() => calculate(true)}>Done</button>
        </div>
      </section>
    )}
  </>;
}

export function RecordText({ label, icon: Icon, value, onChange, action, required, placeholder = label }: {
  label: string;
  icon: LucideIcon;
  value: string;
  onChange: (value: string) => void;
  action?: ReactNode;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="qr-detail-row">
      <label>
        <Icon aria-hidden="true" />
        <input type="text" aria-label={label} required={required} placeholder={placeholder} value={value}
          onChange={(event) => onChange(event.target.value)} />
      </label>
      {action}
    </div>
  );
}

export function RecordLedgerSwitch({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="qr-ledger">
    Record in ledger &amp; adjust account balance
    <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
  </label>;
}