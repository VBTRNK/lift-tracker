// A small RFC 4180 reader: comma-separated, double-quoted fields with ""
// escapes and line breaks inside quotes, CRLF or LF, an optional BOM.

/**
 * An error about the input whose message is fixed text and line numbers, so
 * the script may print it. Any other error is reported without its message.
 */
export class ImportInputError extends Error {}

export interface CsvRow {
  /** 1-based line number where the record starts, for problem reports. */
  line: number;
  fields: string[];
}

export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endRow = () => {
    fields.push(field);
    if (!(fields.length === 1 && fields[0] === "")) rows.push({ line: rowLine, fields });
    fields = [];
    field = "";
  };

  for (; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (char === "\n") line++;
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ",") {
      fields.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
      rowLine = line;
    } else {
      field += char;
    }
  }
  if (quoted) throw new ImportInputError(`Unclosed quote in the record starting on line ${rowLine}`);
  if (field !== "" || fields.length > 0) endRow();
  return rows;
}
