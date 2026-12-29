import { Fragment, isValidElement, type ReactNode } from 'react';
import { Counted, afterText, keyOf, piecesOf, textOf } from '@obelus/i18n';

/** The text that a link or an emphasis ends with. */
function endOf(value: ReactNode): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return endOf((value as ReactNode[]).at(-1));
  return isValidElement<{ children?: ReactNode }>(value) ? endOf(value.props.children) : '';
}

/** Like say`...`, for sentences with links or emphasis in them: rich`New here? ${<a>...</a>}`. */
export function rich(parts: TemplateStringsArray, ...values: (ReactNode | Counted)[]): ReactNode {
  let before = '';
  return piecesOf(keyOf(parts), values).map((piece) => {
    if (typeof piece === 'string') {
      const text = afterText(before, piece);
      before = text;
      return text;
    }
    const value = values[piece.index];
    if (value instanceof Counted || typeof value === 'number') return (before = textOf(value, piece.form));
    before = endOf(value);
    return <Fragment key={piece.index}>{value}</Fragment>;
  });
}
