import type { DocumentStatus } from '@prisma/client';

import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

/** Document metadata safe for staff: never includes text, chunks, or embeddings. */
export interface KnowledgeDocumentSummary {
  id: string;
  title: string;
  source: string | null;
  mimeType: string | null;
  status: DocumentStatus;
  chunkCount: number;
  characterCount: number | null;
  /** 1 for the original upload; +1 each time the file is replaced. */
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy: { id: string; name: string } | null;
}

const summarySelect = {
  id: true,
  title: true,
  source: true,
  mimeType: true,
  status: true,
  metadata: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
  _count: { select: { chunks: true } },
} as const;

type SummaryRow = {
  id: string;
  title: string;
  source: string | null;
  mimeType: string | null;
  status: DocumentStatus;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  createdBy: { id: string; name: string } | null;
  _count: { chunks: number };
};

function characterCountOf(metadata: unknown): number | null {
  if (typeof metadata === 'object' && metadata !== null && 'characterCount' in metadata) {
    const value = (metadata as { characterCount: unknown }).characterCount;
    return typeof value === 'number' ? value : null;
  }

  return null;
}

/** Version number stored in a document's metadata (1 when absent). */
export function versionOf(metadata: unknown): number {
  if (typeof metadata === 'object' && metadata !== null && 'version' in metadata) {
    const value = (metadata as { version: unknown }).version;
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  }
  return 1;
}

function toSummary(row: SummaryRow): KnowledgeDocumentSummary {
  return {
    id: row.id,
    title: row.title,
    source: row.source,
    mimeType: row.mimeType,
    status: row.status,
    chunkCount: row._count.chunks,
    characterCount: characterCountOf(row.metadata),
    version: versionOf(row.metadata),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
  };
}

function documentNotFound(): AppError {
  return new AppError(404, 'DOCUMENT_NOT_FOUND', 'Knowledge document not found');
}

export async function listKnowledgeDocuments(): Promise<KnowledgeDocumentSummary[]> {
  const rows = await prisma.knowledgeDocument.findMany({
    select: summarySelect,
    orderBy: { createdAt: 'desc' },
  });

  return rows.map(toSummary);
}

export async function getKnowledgeDocument(id: string): Promise<KnowledgeDocumentSummary> {
  const row = await prisma.knowledgeDocument.findUnique({ where: { id }, select: summarySelect });

  if (!row) throw documentNotFound();

  return toSummary(row);
}

/** Deletes the document; its chunks and embeddings cascade in the database. */
export async function deleteKnowledgeDocument(id: string): Promise<void> {
  const { count } = await prisma.knowledgeDocument.deleteMany({ where: { id } });

  if (count === 0) throw documentNotFound();
}

/**
 * Checks a new version of document `id` before the costly embedding step:
 * 404 if the document is gone, 409 if the file is identical to the current
 * version or to another document.
 */
export async function assertReplaceable(id: string, checksum: string): Promise<void> {
  const target = await prisma.knowledgeDocument.findUnique({
    where: { id },
    select: { checksum: true },
  });
  if (!target) throw documentNotFound();
  if (target.checksum === checksum) {
    throw new AppError(409, 'DOCUMENT_UNCHANGED', 'This file is identical to the current version.');
  }
  await assertNotDuplicate(checksum);
}

/** Throws 409 when a document with the same file checksum already exists. */
export async function assertNotDuplicate(checksum: string): Promise<void> {
  const existing = await prisma.knowledgeDocument.findUnique({
    where: { checksum },
    select: { id: true, title: true },
  });

  if (existing) {
    throw new AppError(409, 'DUPLICATE_DOCUMENT', 'This file has already been uploaded.', {
      documentId: existing.id,
      title: existing.title,
    });
  }
}
