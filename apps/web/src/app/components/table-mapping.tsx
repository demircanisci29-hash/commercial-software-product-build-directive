import type { ColumnField, ColumnMap } from '@obelus/engine';
import type { TablePreview } from '@obelus/shared';
import { Field } from './ui.tsx';
import { say } from '@obelus/i18n';

export const FIELD_NAMES: Record<ColumnField, string> = {
  code: say`Product code`,
  gtin: say`Barcode`,
  name: say`Name##of a product`,
  price: say`Price`,
  currency: say`Currency`,
  unit: say`Unit`,
  per: say`Price is for`,
  minQuantity: say`From quantity`,
  validFrom: say`Valid from`,
  validTo: say`Valid to`,
  supplier: say`Supplier`,
  supplierVat: say`VAT number`,
  number: say`Invoice number`,
  date: say`Invoice date`,
  dueDate: say`Due date`,
  quantity: say`Quantity`,
  net: say`Line total`,
  vatRate: say`VAT rate`,
};

export interface Choice {
  sheet: number;
  header: number;
  columns: ColumnMap;
}

/** Shows the first rows of a spreadsheet with a choice above each column. */
export function TableMapping({ preview, fields, onChange }: { preview: TablePreview; fields: readonly ColumnField[]; onChange: (choice: Partial<Choice>) => void }) {
  const width = Math.max(...preview.rows.map((r) => r.length), 1);
  const fieldOf = (column: number) => fields.find((field) => preview.columns[field] === column) ?? '';
  const assign = (column: number, field: string) => {
    const columns: ColumnMap = Object.fromEntries(Object.entries(preview.columns).filter(([key, value]) => value !== column && key !== field));
    if (field) columns[field as ColumnField] = column;
    onChange({ sheet: preview.sheet, header: preview.header, columns });
  };
  return (
    <>
      <div className="form-row">
        {preview.sheets.length > 1 ? (
          <Field label={say`Sheet`}>
            <select className="input" value={preview.sheet} onChange={(e) => onChange({ sheet: Number(e.target.value) })}>
              {preview.sheets.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label={say`Headings are in row`}>
          <select className="input" value={preview.header} onChange={(e) => onChange({ sheet: preview.sheet, header: Number(e.target.value), columns: preview.columns })}>
            <option value={-1}>{say`There are no headings`}</option>
            {preview.rows.slice(0, 20).map((row, i) => (
              // oxlint-disable-next-line react/no-array-index-key
              <option key={i} value={i}>
                {i + 1}: {row.filter(Boolean).slice(0, 4).join(', ').slice(0, 50)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- people who use the keyboard need to scroll it */}
      <section className="preview" tabIndex={0} aria-label={say`First rows of the file`}>
        <table>
          <thead>
            <tr>
              {Array.from({ length: width }, (_, column) => (
                <th key={column}>
                  <select className="input" aria-label={say`Column ${column + 1}`} value={fieldOf(column)} onChange={(e) => assign(column, e.target.value)}>
                    <option value="">{say`Not used`}</option>
                    {fields.map((field) => (
                      <option key={field} value={field}>
                        {FIELD_NAMES[field]}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.slice(0, 12).map((row, r) => (
              // oxlint-disable-next-line react/no-array-index-key
              <tr key={r} className={r === preview.header ? 'heading' : r < preview.header ? 'above' : ''}>
                {Array.from({ length: width }, (_, column) => (
                  <td key={column} className={fieldOf(column) && r > preview.header ? 'chosen' : ''}>
                    {row[column] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
