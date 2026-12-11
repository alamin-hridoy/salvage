import DynamicTable from '@atlaskit/dynamic-table';
import Lozenge from '@atlaskit/lozenge';
import type { ColumnProfile, Profile } from '../api';

const percent = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

function TypeCell({ column }: { column: ColumnProfile }) {
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <span>{column.type}</span>
      {column.dateFormat !== null && <small>{column.dateFormat}</small>}
      {column.dateFormatAmbiguous && (
        <span>
          <Lozenge appearance="moved">day/month unclear</Lozenge>
        </span>
      )}
    </div>
  );
}

const HEAD = {
  cells: [
    { key: 'column', content: 'Column' },
    { key: 'type', content: 'Type' },
    { key: 'empty', content: 'Empty' },
    { key: 'distinct', content: 'Distinct' },
    { key: 'bad', content: "Don't fit type" },
    { key: 'top', content: 'Top values' },
    { key: 'samples', content: 'Samples' },
  ],
};

/** SPEC §2 item 2. Values are shown as text (React escapes them) and are already cut to 50 characters. */
export function ProfileTable({ profile }: { profile: Profile }) {
  const rows = profile.columns.map((c) => ({
    key: String(c.index),
    cells: [
      { key: 'column', content: <strong>{c.name}</strong> },
      { key: 'type', content: <TypeCell column={c} /> },
      { key: 'empty', content: `${c.emptyCount} (${percent(c.nullRate)})` },
      { key: 'distinct', content: c.distinctCount },
      {
        key: 'bad',
        content: c.badCount > 0 ? <Lozenge appearance="removed">{c.badCount}</Lozenge> : '0',
      },
      {
        key: 'top',
        content: (
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {c.top.map((t) => (
              <li key={t.value}>
                {t.value} <small>×{t.count}</small>
              </li>
            ))}
          </ul>
        ),
      },
      { key: 'samples', content: c.samples.join(' · ') },
    ],
  }));
  return (
    <DynamicTable
      caption={`Column profile — ${profile.rowCount} rows, ${profile.columnCount} columns`}
      head={HEAD}
      rows={rows}
      isFixedSize
    />
  );
}
