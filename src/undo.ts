// Undo for the plugin's own changes: moves, renames, edits, sales, lending, packing. Each write records
// the note's text before and after (and its old path when it was renamed); writes that follow one
// another within a moment (a place renamed with everything in it, a box unpacked) are one step. A note
// edited by hand since is left alone rather than overwritten. Pure.

export interface UndoEntry {
  path: string;
  /** Where it was before this step renamed it. */
  fromPath?: string;
  /** The text before the first write in this step; null when the step created the note. */
  before: string | null;
  /** The text after the last write. */
  after: string;
  label: string;
}

export interface UndoStep {
  entries: UndoEntry[];
  at: number;
}

/** How close together writes must be to count as one action. */
export const STEP_GAP_MS = 1500;
const MAX_STEPS = 30;

export class UndoStack {
  private steps: UndoStep[] = [];

  record(entry: UndoEntry, now: number): void {
    if (entry.before === entry.after && !entry.fromPath) return;
    const top = this.steps[this.steps.length - 1];
    if (top && now - top.at < STEP_GAP_MS) {
      const same = top.entries.find((e) => e.path === entry.path || (entry.fromPath && e.path === entry.fromPath));
      if (same) {
        same.after = entry.after;
        if (entry.fromPath && entry.path !== same.path) {
          same.fromPath = same.fromPath ?? entry.fromPath;
          same.path = entry.path;
        }
        if (same.fromPath === same.path) delete same.fromPath;
      } else top.entries.push(entry);
      top.at = now;
      return;
    }
    this.steps.push({ entries: [entry], at: now });
    if (this.steps.length > MAX_STEPS) this.steps.shift();
  }

  peek(): UndoStep | null {
    return this.steps[this.steps.length - 1] ?? null;
  }

  pop(): UndoStep | null {
    return this.steps.pop() ?? null;
  }

  get size(): number {
    return this.steps.length;
  }
}

/** "move Kettle", or "move Kettle, and 3 more". */
export function stepLabel(step: UndoStep): string {
  const [first, ...rest] = step.entries;
  return rest.length ? `${first.label}, and ${rest.length} more` : first.label;
}

/** What undoing an entry does, given the note's text now (null if it's gone). */
export type UndoAction = { kind: "restore"; text: string; renameTo?: string } | { kind: "trash" } | { kind: "skip"; why: string };

export function undoAction(entry: UndoEntry, current: string | null): UndoAction {
  if (current === null) return { kind: "skip", why: "it's gone" };
  if (current !== entry.after) return { kind: "skip", why: "it was edited since" };
  if (entry.before === null) return { kind: "trash" };
  return entry.fromPath ? { kind: "restore", text: entry.before, renameTo: entry.fromPath } : { kind: "restore", text: entry.before };
}

/** What a change to an item is called on the Undo button. */
export function changeLabel(name: string, keys: string[], renamedFrom?: string): string {
  if (renamedFrom) return `rename ${renamedFrom}`;
  const k = new Set(keys);
  if (k.has("lentTo")) return `lending ${name}`;
  if (k.has("soldPrice") || k.has("soldDate") || (k.has("active") && k.size === 1)) return `${name}'s status`;
  if (k.size === 1 && k.has("place")) return `move ${name}`;
  if (k.size === 1 && k.has("destination")) return `${name}'s room`;
  if (k.has("restocks")) return `restock ${name}`;
  if (k.size === 1 && k.has("stock")) return `use one ${name}`;
  return `edit ${name}`;
}
