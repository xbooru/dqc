/** Доменные типы Lava Core. Ни DOM, ни React, ни CSS здесь нет. */
export type MediaKind = 'audio' | 'image' | 'video';

export interface AttachmentRef {
  path: string;
  kind: MediaKind | 'file';
  mime?: string;
  size?: number;
}

export interface Note {
  path: string;
  title: string;
  body: string;
  tags: readonly string[];
  attachments: readonly AttachmentRef[];
  createdAt: number;
  updatedAt: number;
}

export interface NoteInput {
  path: string;
  title?: string;
  body?: string;
  tags?: readonly string[];
  attachments?: readonly AttachmentRef[];
}

export interface VaultSnapshot {
  version: 1;
  notes: readonly Note[];
  /** Явные папки (нормализованные пути). В старых снапшотах поля нет. */
  folders?: readonly string[];
}

export type CoreEvent =
  | { type: 'changed'; path: string }
  | { type: 'deleted'; path: string }
  | { type: 'ready' }
  | { type: 'folders' };

export interface CoreStorage {
  load(): Promise<VaultSnapshot | undefined>;
  save(snapshot: VaultSnapshot): Promise<void>;
  loadAttachment?(path: string): Promise<Blob | undefined>;
  saveAttachment?(path: string, blob: Blob): Promise<void>;
  deleteAttachment?(path: string): Promise<void>;
  listAttachments?(): Promise<string[]>;
}

export type Listener = (event: CoreEvent) => void;
