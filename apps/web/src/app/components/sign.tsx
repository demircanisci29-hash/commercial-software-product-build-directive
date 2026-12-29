import type { RuleId, Weight } from '@obelus/engine';
import { RULES } from '@obelus/engine';
import { say, sayLater } from '@obelus/i18n';

/** The obelus. Solid for a claim, hollow for a question, and a warning sign for an alert, so colour is never needed. */
export function Sign({ weight, className = '', title }: { weight: Weight; className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`sign sign-${weight} ${className}`} aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title ? <title>{title}</title> : null}
      {weight === 'alert' ? (
        <>
          <path d="M10 2.6 18.2 17H1.8Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M10 8v4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
        </>
      ) : (
        <>
          <rect x="2" y="8.7" width="16" height="2.6" rx="1.3" fill="currentColor" />
          {weight === 'claim' ? (
            <>
              <circle cx="10" cy="4.2" r="2.3" fill="currentColor" />
              <circle cx="10" cy="15.8" r="2.3" fill="currentColor" />
            </>
          ) : (
            <>
              <circle cx="10" cy="4.2" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="10" cy="15.8" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </>
          )}
        </>
      )}
    </svg>
  );
}

export const WEIGHT_NAMES: Record<Weight, { short: string; about: string }> = {
  claim: { short: say`Claim##a mark to claim`, about: say`The invoice contradicts an agreement or its own sums. You can ask for this money back.` },
  ask: { short: say`Ask`, about: say`Something changed that nobody told you about. Worth a question before you pay.` },
  alert: { short: say`Alert`, about: say`Stop and check this before paying.` },
};

export function RuleTag({ rule, weight }: { rule: RuleId; weight: Weight }) {
  const tone = weight === 'claim' ? 'canary' : weight === 'ask' ? 'sky' : 'rose';
  return <span className={`tag tag-${tone}`}>{sayLater(RULES[rule].label)}</span>;
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <span className="logo" style={{ fontSize: size }}>
      <LogoMark />
      <span>Obelus</span>
    </span>
  );
}

export function LogoMark() {
  return (
    <svg viewBox="0 0 32 32" className="logo-mark" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--canary)" />
      <rect x="6" y="14" width="20" height="4" rx="2" fill="var(--canary-ink)" />
      <circle cx="16" cy="8.4" r="2.9" fill="var(--canary-ink)" />
      <circle cx="16" cy="23.6" r="2.9" fill="var(--canary-ink)" />
    </svg>
  );
}
