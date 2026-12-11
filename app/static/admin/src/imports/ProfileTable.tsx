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
    // Widths are percentages; values (up to 50 characters) get the room.
    { key: 'column', content: 'Column', width: 13 },
    { key: 'type', content: 'Type', width: 11 },
    { key: 'empty', content: 'Empty', width: 9 },
    { key: 'distinct', content: 'Distinct', width: 7 },
    { key: 'bad', content: "Don't fit type", width: 8 },
    { key: 'top', content: 'Top values', width: 28 },
    { key: 'samples', content: 'Samples', width: 24 },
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
              <li key={t.value} style={{ overflowWrap: 'anywhere' }}>
                {t.value} <small>×{t.count}</small>
              </li>
            ))}
          </ul>
        ),
      },
      { key: 'samples', content: <span style={{ overflowWrap: 'anywhere' }}>{c.samples.join(' · ')}</span> },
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
