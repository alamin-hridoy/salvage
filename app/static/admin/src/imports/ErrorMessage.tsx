import SectionMessage from '@atlaskit/section-message';

/** An error box with one line per problem. Lines never contain cell values. */
export function ErrorMessage({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <SectionMessage appearance="error" title={title}>
      {lines.length === 1 ? (
        <p>{lines[0]}</p>
      ) : (
        <ul style={{ margin: 0, paddingLeft: 16 }}>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </SectionMessage>
  );
}
