// Rust strings cannot contain isolated UTF-16 code units. Escape the marker itself for a lossless round trip.
const textEscape = '\uE000';
export function serializeForRust(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) =>
    typeof field === 'string'
      ? field.replace(
          /\uE000|[\uD800-\uDFFF]/gu,
          (unit) =>
            textEscape + (unit === textEscape ? textEscape : unit.charCodeAt(0).toString(16)),
        )
      : field,
  );
}

export function originalText(text: string): string {
  return text.replace(/\uE000(\uE000|[0-9a-f]{4})/gu, (_match, code: string) =>
    code === textEscape ? textEscape : String.fromCharCode(Number.parseInt(code, 16)),
  );
}
