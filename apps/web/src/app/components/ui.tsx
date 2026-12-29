import { ArrowClockwise } from '@phosphor-icons/react/dist/csr/ArrowClockwise';
import { Check } from '@phosphor-icons/react/dist/csr/Check';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { Copy } from '@phosphor-icons/react/dist/csr/Copy';
import { Info } from '@phosphor-icons/react/dist/csr/Info';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { WarningCircle } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { cloneElement, createContext, use, useCallback, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ComponentType, type InputHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { Failure } from '../api.ts';
import { asFailure } from '../queries.ts';
import { editable, readNumber, say } from '@obelus/i18n';

export type Icon = ComponentType<{ size?: number | string; weight?: 'regular' | 'bold' | 'fill' | 'light'; className?: string }>;

// --- Buttons ---------------------------------------------------------------------------------------------------------

type Look = 'primary' | 'normal' | 'quiet' | 'danger';
interface Shared {
  look?: Look;
  size?: 'small' | 'large';
  icon?: Icon;
  wide?: boolean;
}

const classes = ({ look = 'normal', size, wide }: Shared, iconOnly: boolean) =>
  ['btn', look !== 'normal' && `btn-${look}`, size && `btn-${size}`, wide && 'btn-wide', iconOnly && 'btn-icon'].filter(Boolean).join(' ');

export function Button({ look, size, icon: IconPart, wide, busy = false, children, className = '', type = 'button', disabled, ...rest }: Shared & { busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    // oxlint-disable-next-line react/button-has-type -- the type is passed through and defaults to "button"
    <button type={type} className={`${classes({ look, size, wide }, !children)} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spinner" aria-hidden="true" /> : IconPart ? <IconPart size={18} /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({ to, look, size, icon: IconPart, wide, children, ...rest }: Shared & { to: string; children?: ReactNode; 'aria-label'?: string }) {
  return (
    <Link href={to} className={classes({ look, size, wide }, !children)} {...rest}>
      {IconPart ? <IconPart size={18} /> : null}
      {children}
    </Link>
  );
}

/** A link to a file from the server. */
export function DownloadLink({ href, look, size, icon: IconPart, busy = false, children }: Shared & { href: string; busy?: boolean; children: ReactNode }) {
  if (busy) return <Button {...(look ? { look } : {})} {...(size ? { size } : {})} busy>{children}</Button>;
  return (
    <a href={href} className={classes({ look, size }, false)} download>
      {IconPart ? <IconPart size={18} /> : null}
      {children}
    </a>
  );
}

export function CopyButton({ text, label = say`Copy`, look, size, busy = false }: Shared & { text: string; label?: string; busy?: boolean }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2000);
  };
  return (
    <Button look={look ?? 'normal'} {...(size ? { size } : {})} icon={state === 'done' ? Check : Copy} busy={busy} onClick={copy}>
      {state === 'done' ? say`Copied` : state === 'failed' ? say`Copying was blocked` : label}
    </Button>
  );
}

// --- Forms -----------------------------------------------------------------------------------------------------------

export function Field({ label, hint, problem, optional, children }: { label: ReactNode; hint?: ReactNode; problem?: string | undefined; optional?: boolean; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  // A problem replaces the hint, because it usually says the same thing more clearly.
  const described = problem ? `${id}-problem` : hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} {optional ? <span className="optional">{say`(optional)`}</span> : null}
      </label>
      {cloneElement(children, { id, 'aria-describedby': described, 'aria-invalid': problem ? true : undefined } as object)}
      {problem ? (
        <span className="problem" id={`${id}-problem`}>
          <WarningCircle size={14} weight="fill" />
          {problem}
        </span>
      ) : hint ? (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/** A text input with something inside it: an icon in front or a unit behind. Passes its id to the input itself. */
/** A field for an amount. People type it the way their language writes numbers, and `value` is always one like "1234.5". */
export function DecimalInput({ value, onValue, ...rest }: Omit<ComponentProps<typeof InputWith>, 'value' | 'onChange'> & { value: string; onValue: (value: string) => void }) {
  const [typed, setTyped] = useState(() => editable(value));
  const read = (text: string) => readNumber(text) ?? text;
  return (
    <InputWith
      inputMode="decimal"
      {...rest}
      value={read(typed) === value ? typed : editable(value)}
      onChange={(event) => {
        setTyped(event.target.value);
        onValue(read(event.target.value));
      }}
    />
  );
}

export function InputWith({ icon: IconPart, suffix, maxWidth, ...rest }: InputHTMLAttributes<HTMLInputElement> & { icon?: Icon; suffix?: string; maxWidth?: string }) {
  return (
    <div className="input-group" style={maxWidth ? { maxWidth } : undefined}>
      {IconPart ? <IconPart size={18} /> : null}
      <input className="input" {...rest} />
      {suffix ? <span className="suffix">{suffix}</span> : null}
    </div>
  );
}

export function Checkbox({ label, hint, kind = 'checkbox', toggle = false, ...rest }: { label: ReactNode; hint?: ReactNode; kind?: 'checkbox' | 'radio'; toggle?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={`check ${toggle ? 'switch' : ''}`}>
      <input type={kind} role={toggle ? 'switch' : undefined} {...rest} />
      <span>
        {label}
        {hint ? <span className="hint">{hint}</span> : null}
      </span>
    </label>
  );
}

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; count?: number | undefined }[]; onChange: (value: T) => void }) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
          {option.count === undefined ? null : <span className="count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

// --- Messages --------------------------------------------------------------------------------------------------------

const NOTICE_ICONS = { plain: Info, rose: WarningCircle, canary: Warning, sky: Info, mint: CheckCircle };

export function Notice({ tone = 'plain', icon, className = '', children, action }: { tone?: keyof typeof NOTICE_ICONS; icon?: Icon; className?: string; children: ReactNode; action?: ReactNode }) {
  const IconPart = icon ?? NOTICE_ICONS[tone];
  return (
    <div className={`notice ${tone === 'plain' ? '' : `notice-${tone}`} ${className}`} role={tone === 'rose' ? 'alert' : 'status'}>
      <IconPart size={19} weight={tone === 'plain' ? 'regular' : 'fill'} />
      <div>{children}</div>
      {action}
    </div>
  );
}

/** The message of a failed change, unless it is already shown next to a field. */
export function FormProblem({ failure }: { failure: Failure | null | undefined }) {
  if (!failure || Object.keys(failure.fields).length > 0) return null;
  return <Notice tone="rose">{failure.message}</Notice>;
}

export function LoadProblem({ error, retry }: { error: unknown; retry?: () => void }) {
  const failure = asFailure(error);
  return (
    <div className="empty" role="alert">
      <EmptyArt kind={failure.status === 404 ? 'missing' : 'broken'} />
      <h2>{failure.status === 404 ? say`Nothing here` : failure.code === 'offline' ? say`No connection` : say`This did not load`}</h2>
      <p>
        {failure.message}
        {failure.requestId ? <> {say`Mention ${failure.requestId} if you contact support.`}</> : null}
      </p>
      {retry && failure.status !== 404 ? (
        <Button icon={ArrowClockwise} onClick={retry}>
          {say`Try again`}
        </Button>
      ) : null}
    </div>
  );
}

export function Empty({ title, children, art = 'clean', actions }: { title: string; children?: ReactNode; art?: Art; actions?: ReactNode }) {
  return (
    <div className="empty">
      <EmptyArt kind={art} />
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {actions ? <div className="form-actions">{actions}</div> : null}
    </div>
  );
}

type Art = 'clean' | 'waiting' | 'missing' | 'broken';

/** Small drawings of a sheet of paper, for pages that have nothing to show. */
function EmptyArt({ kind }: { kind: Art }) {
  return (
    <svg className="empty-art" viewBox="0 0 136 104" aria-hidden="true">
      <path d="M22 98 H124" stroke="var(--line)" strokeWidth="2" strokeLinecap="round" />
      <g transform={kind === 'broken' ? 'rotate(-7 60 60)' : undefined}>
        <path d="M34 8h50l16 16v70H34z" fill="var(--paper)" />
        <path d="M84 8v16h16z" fill="var(--paper-line)" />
        <path d="M44 8v86" stroke="var(--paper-margin)" strokeWidth="1.5" />
        {kind === 'waiting' ? (
          <path d="M52 40h36M52 52h36M52 64h36M52 76h22" stroke="var(--paper-line)" strokeWidth="3" strokeDasharray="4 6" strokeLinecap="round" />
        ) : (
          <path d="M52 40h36M52 52h36M52 64h36M52 76h22" stroke="var(--paper-line)" strokeWidth="4" strokeLinecap="round" />
        )}
        {kind === 'clean' ? <path d="m72 78 8 8 18-21" fill="none" stroke="oklch(0.52 0.11 160)" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" /> : null}
        {kind === 'missing' ? (
          <g fill="var(--pen)">
            <rect x="60" y="56" width="26" height="4.5" rx="2.2" />
            <circle cx="73" cy="48" r="4" />
            <circle cx="73" cy="68.500" r="4" />
          </g>
        ) : null}
        {kind === 'broken' ? <path d="m34 58 14-7 12 9 14-10 12 8 14-6" fill="none" stroke="var(--ground)" strokeWidth="5" /> : null}
      </g>
    </svg>
  );
}

export function Loading({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" style={{ display: 'grid', gap: '0.9rem', paddingBlock: '1rem' }}>
      <span className="sr-only">{say`Loading`}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: '1.6rem', width: `${100 - ((i * 17) % 38)}%` }} />
      ))}
    </div>
  );
}

// --- Dialog ----------------------------------------------------------------------------------------------------------

/** The browser's own dialog: it keeps the focus inside, closes with Escape and lies above everything else. */
export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'dialog-wide' : ''}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === ref.current) {
          const box = ref.current.getBoundingClientRect();
          const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
          if (!inside) onClose();
        }
      }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <Button look="quiet" size="small" icon={X} aria-label={say`Close`} onClick={onClose} />
      </header>
      <div className="body">{children}</div>
    </dialog>
  );
}

// --- Menu ------------------------------------------------------------------------------------------------------------

export function Menu({ button, children, align = 'right', up = false, label }: { button: ReactElement; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; up?: boolean; label: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      const items = [...(root.current?.querySelectorAll<HTMLElement>('.menu :is(a, button):not(:disabled)') ?? [])];
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector<HTMLElement>(':scope > button, :scope > * > button')?.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(index + step + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    root.current?.querySelector<HTMLElement>('.menu :is(a, button)')?.focus();
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={root} style={{ position: 'relative' }}>
      {cloneElement(button, { onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu' } as object)}
      {open ? (
        <div className="menu" role="menu" aria-label={label} style={{ [align]: 0, ...(up ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }) }}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

// --- Toasts ----------------------------------------------------------------------------------------------------------

interface ToastItem {
  id: number;
  tone: 'mint' | 'rose' | 'plain';
  text: ReactNode;
  action?: { label: string; run: () => void };
}
type ShowToast = (text: ReactNode, options?: { tone?: ToastItem['tone']; action?: ToastItem['action'] }) => void;
const ToastContext = createContext<ShowToast>(() => {});
export const useToast = (): ShowToast => use(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const remove = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const show = useCallback<ShowToast>(
    (text, options = {}) => {
      const id = next.current;
      next.current += 1;
      setItems((list) => [...list.slice(-2), { id, tone: options.tone ?? 'mint', text, ...(options.action ? { action: options.action } : {}) }]);
      setTimeout(() => remove(id), options.action ? 8000 : 4500);
    },
    [remove],
  );
  const icons = useMemo(() => ({ mint: CheckCircle, rose: WarningCircle, plain: Info }), []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((toast) => {
          const IconPart = icons[toast.tone];
          return (
            <div key={toast.id} className="toast">
              <IconPart size={19} weight="fill" {...({ color: toast.tone === 'plain' ? 'var(--text-3)' : `var(--${toast.tone})` } as object)} />
              <div>{toast.text}</div>
              {toast.action ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    toast.action?.run();
                    remove(toast.id);
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </ToastContext>
  );
}

/** Shows failed changes that have no form of their own. */
export function useFailToast(): (error: unknown) => void {
  const toast = useToast();
  return useCallback((error: unknown) => toast(asFailure(error).message, { tone: 'rose' }), [toast]);
}

export function PageHead({ title, children, actions, compact = false }: { title: ReactNode; children?: ReactNode; actions?: ReactNode; compact?: boolean }) {
  return (
    <header className={`page-head ${compact ? 'compact' : ''}`}>
      <div>
        <h1>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
      {actions ? <div className="form-actions">{actions}</div> : null}
    </header>
  );
}
