import type { CoreStorage, VaultSnapshot } from './model';

export class MemoryStorage implements CoreStorage {
  private snapshot: VaultSnapshot | undefined;
  private attachments = new Map<string, Blob>();
  async load(): Promise<VaultSnapshot | undefined> { return this.snapshot ? structuredClone(this.snapshot) : undefined; }
  async save(snapshot: VaultSnapshot): Promise<void> { this.snapshot = structuredClone(snapshot); }
  async loadAttachment(path: string): Promise<Blob | undefined> { return this.attachments.get(path); }
  async saveAttachment(path: string, blob: Blob): Promise<void> { this.attachments.set(path, blob); }
  async deleteAttachment(path: string): Promise<void> { this.attachments.delete(path); }
  async listAttachments(): Promise<string[]> { return [...this.attachments.keys()]; }
}
