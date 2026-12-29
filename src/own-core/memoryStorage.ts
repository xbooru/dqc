import type { CoreStorage, VaultSnapshot } from './model';

export class MemoryStorage implements CoreStorage {
  private snapshot: VaultSnapshot | undefined;
  async load(): Promise<VaultSnapshot | undefined> { return this.snapshot ? structuredClone(this.snapshot) : undefined; }
  async save(snapshot: VaultSnapshot): Promise<void> { this.snapshot = structuredClone(snapshot); }
}
