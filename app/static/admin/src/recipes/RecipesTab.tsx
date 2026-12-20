import { useState, type FormEvent } from 'react';
import Button from '@atlaskit/button/new';
import { Checkbox } from '@atlaskit/checkbox';
import Heading from '@atlaskit/heading';
import SectionMessage from '@atlaskit/section-message';
import TextArea from '@atlaskit/textarea';
import { buildRecipe } from '../../../../src/core/recipes/build';
import { DIALECT_NAMES, exportTips, RECIPES } from '../../../../src/core/recipes/describe';
import { DIALECTS, parseRecipe, RECIPE_FIELDS, RECIPE_KINDS, type RecipeText } from '../../../../src/core/recipes/params';
import { Choice } from '../ui/Choice';
import { TextInput } from '../ui/TextInput';

export const EMPTY_RECIPE: RecipeText = {
  kind: 'customFieldValuesWide',
  dialect: 'postgresql',
  fieldNames: '',
  projectKeys: '',
  keyRenames: '',
  includeInactive: false,
  pluginKey: '',
  propertyKey: '',
};

const KIND_OPTIONS = RECIPE_KINDS.map((value) => ({ value, label: RECIPES[value].name }));
const DIALECT_OPTIONS = DIALECTS.map((value) => ({ value, label: DIALECT_NAMES[value] }));

function Setting({ field, text, set }: { field: (typeof RECIPE_FIELDS)[RecipeText['kind']][number]; text: RecipeText; set: (patch: Partial<RecipeText>) => void }) {
  switch (field) {
    case 'fieldNames':
      return (
        <div style={{ display: 'grid', gap: 4, maxWidth: 456 }}>
          <label htmlFor="recipe-fields">Custom field names, one per line</label>
          <TextArea id="recipe-fields" minimumRows={4} value={text.fieldNames} placeholder={'Risk level\nReview date'} onChange={(e: FormEvent<HTMLTextAreaElement>) => set({ fieldNames: e.currentTarget.value })} />
        </div>
      );
    case 'projectKeys':
      return <TextInput id="recipe-projects" label="Project keys" width={456} value={text.projectKeys} placeholder="ACME, OPS" onChange={(projectKeys) => set({ projectKeys })} />;
    case 'keyRenames':
      return <TextInput id="recipe-renames" label="Changed project keys (optional)" width={456} value={text.keyRenames} placeholder="OLD=NEW" onChange={(keyRenames) => set({ keyRenames })} />;
    case 'pluginKey':
      return <TextInput id="recipe-plugin" label="Plugin key of the retired app" width={456} value={text.pluginKey} placeholder="com.example.riskregister" onChange={(pluginKey) => set({ pluginKey })} />;
    case 'propertyKey':
      return <TextInput id="recipe-property" label="Property key (optional)" width={456} value={text.propertyKey} placeholder="com.example.riskregister.meta" onChange={(propertyKey) => set({ propertyKey })} />;
    case 'includeInactive':
      return <Checkbox label="Include inactive users" isChecked={text.includeInactive} onChange={(e) => set({ includeInactive: e.currentTarget.checked })} />;
  }
}

/** Writes the SQL an admin runs on their own Data Center database. Everything happens in the browser. */
export function RecipesTab({ text, onChange }: { text: RecipeText; onChange: (text: RecipeText) => void }) {
  const [copied, setCopied] = useState<{ sql: string; ok: boolean } | null>(null);
  const set = (patch: Partial<RecipeText>) => onChange({ ...text, ...patch });
  const parsed = parseRecipe(text);
  const sql = parsed.ok ? buildRecipe(parsed.recipe, new Date().toISOString().slice(0, 10)) : null;
  const { purpose, next } = RECIPES[text.kind];

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied({ sql: value, ok: true });
    } catch {
      setCopied({ sql: value, ok: false });
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16, paddingTop: 16, width: '100%' }}>
      <Heading size="small">Export data from Jira Data Center</Heading>
      <p style={{ margin: 0 }}>Salvage writes the SQL. You run it on your own database, so run it on a replica or with a read-only user. Nothing here connects to your Data Center.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Choice id="recipe-kind" label="What to export" value={text.kind} options={KIND_OPTIONS} onChange={(kind) => set({ kind })} />
        <Choice id="recipe-dialect" label="Database" value={text.dialect} options={DIALECT_OPTIONS} onChange={(dialect) => set({ dialect })} />
      </div>
      <p style={{ margin: 0 }}>{purpose}</p>
      {RECIPE_FIELDS[text.kind].map((field) => (
        <Setting key={field} field={field} text={text} set={set} />
      ))}
      {!parsed.ok && (
        <SectionMessage title="To get the SQL">
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {parsed.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </SectionMessage>
      )}
      {sql !== null && (
        <section style={{ display: 'grid', gap: 8 }} aria-label="Generated SQL">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Button appearance="primary" onClick={() => void copy(sql)}>
              Copy SQL
            </Button>
            <span aria-live="polite">{copied?.sql === sql && (copied.ok ? 'Copied.' : 'Your browser didn’t allow copying. Select the text below instead.')}</span>
          </div>
          <pre tabIndex={0} style={{ margin: 0, padding: 16, overflow: 'auto', maxHeight: 420, border: '1px solid #DCDFE4', borderRadius: 4, background: '#F7F8F9', fontSize: 12, lineHeight: 1.5 }}>
            {sql}
          </pre>
          <Heading size="xsmall">Then</Heading>
          <p style={{ margin: 0 }}>{next}</p>
          <ul style={{ margin: 0, paddingLeft: 16 }}>
            {exportTips(text.dialect).map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
