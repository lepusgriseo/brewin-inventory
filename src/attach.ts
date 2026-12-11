// Photos and receipts: a file chosen on the device is saved where Obsidian puts attachments (the
// vault's own setting) and the item gets a [[link]] to it; a link or a web address is shown as is.

import { App, TFile } from "obsidian";
import { refTarget } from "./items";

/** Saves a chosen file as an attachment of the note at `notePath`; returns the `[[link]]` to write. */
export async function attachFile(app: App, file: File, base: string, notePath: string): Promise<string> {
  const ext = (/\.([A-Za-z0-9]+)$/.exec(file.name)?.[1] ?? (file.type.split("/")[1] || "bin")).toLowerCase();
  const name = `${base.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || "Attachment"}.${ext}`;
  const path = await app.fileManager.getAvailablePathForAttachment(name, notePath);
  const saved = await app.vault.createBinary(path, await file.arrayBuffer());
  return `[[${saved.name}]]`;
}

/** The vault file a reference points at, if it's a link that resolves. */
export function refFile(app: App, ref: string, fromPath: string): TFile | null {
  const t = refTarget(ref);
  if (!t || t.kind !== "link") return null;
  return app.metadataCache.getFirstLinkpathDest(t.path, fromPath);
}

/** Something an <img> can show, or null when the reference doesn't lead anywhere. */
export function refSrc(app: App, ref: string, fromPath: string): string | null {
  const t = refTarget(ref);
  if (!t) return null;
  if (t.kind === "url") return t.url;
  const f = refFile(app, ref, fromPath);
  return f ? app.vault.getResourcePath(f) : null;
}

/** Opens a reference: a vault file in a new tab, a web address in the browser. */
export function openRef(app: App, ref: string, fromPath: string): void {
  const t = refTarget(ref);
  if (!t) return;
  if (t.kind === "url") {
    window.open(t.url);
    return;
  }
  void app.workspace.openLinkText(t.path, fromPath, "tab");
}
