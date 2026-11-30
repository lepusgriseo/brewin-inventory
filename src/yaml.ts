// Writing a new note's properties as plain YAML, the way the vault's notes already look.

/** Plain YAML for a new note's properties: lists as `- x`, empty as `key:`, text quoted when needed. */
export function yaml(fm: Record<string, unknown>): string {
  const scalar = (v: unknown): string => {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; // a date, written as the vault writes dates
    return /^[\w.\-/ ]+$/.test(s) && !/^(true|false|null|yes|no|~)$/i.test(s) && !/^\d/.test(s.trim()) ? s : JSON.stringify(s);
  };
  let out = "";
  for (const [k, v] of Object.entries(fm)) {
    if (Array.isArray(v)) {
      out += `${k}:\n` + v.map((x) => `  - ${scalar(x)}`).join("\n") + (v.length ? "\n" : "");
    } else {
      const s = scalar(v);
      out += s ? `${k}: ${s}\n` : `${k}:\n`;
    }
  }
  return out;
}
