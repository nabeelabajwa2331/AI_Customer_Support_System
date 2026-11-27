import { Prisma, PrismaClient } from "@prisma/client";

import { versionOf } from "./documents.service.js";
import { assertEmbeddingDimensions } from "./embedding.validation.js";

const prisma = new PrismaClient();

interface ChunkInput {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  embedding: number[];
}

async function insertChunks(tx: Prisma.TransactionClient, documentId: string, chunks: ChunkInput[]) {
  for (const chunk of chunks) {
    const vector = `[${chunk.embedding.join(",")}]`;

    await tx.$executeRaw`
      INSERT INTO document_chunks
        (id, document_id, chunk_index, content, token_count, embedding, created_at)
      VALUES
        (
          ${crypto.randomUUID()}::uuid,
          ${documentId}::uuid,
          ${chunk.chunkIndex},
          ${chunk.content},
          ${chunk.tokenCount},
          ${vector}::vector,
          NOW()
        )
    `;
  }
}

/**
 * Replaces a document's content with a new version in one transaction, so
 * the assistant never sees a half-updated document: old chunks are removed,
 * new ones inserted, and the version number in metadata goes up by one.
 * Returns null when the document does not exist.
 */
export async function replaceKnowledgeDocument(
  id: string,
  input: {
    title: string;
    source?: string;
    mimeType: string;
    text: string;
    checksum: string;
    chunks: ChunkInput[];
    updatedById?: string;
  },
) {
  for (const chunk of input.chunks) {
    assertEmbeddingDimensions(chunk.embedding);
  }

  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const existing = await tx.knowledgeDocument.findUnique({
      where: { id },
      select: { metadata: true },
    });
    if (!existing) return null;

    await tx.documentChunk.deleteMany({ where: { documentId: id } });
    await insertChunks(tx, id, input.chunks);

    return tx.knowledgeDocument.update({
      where: { id },
      data: {
        title: input.title,
        source: input.source,
        mimeType: input.mimeType,
        checksum: input.checksum,
        status: "READY",
        metadata: {
          characterCount: input.text.length,
          chunkCount: input.chunks.length,
          version: versionOf(existing.metadata) + 1,
          replacedAt: new Date().toISOString(),
          ...(input.updatedById ? { replacedById: input.updatedById } : {}),
        },
      },
    });
  });
}

export async function saveKnowledgeDocument(input: {
  title: string;
  source?: string;
  mimeType: string;
  text: string;
  /** SHA-256 of the uploaded file, used to reject duplicate uploads. */
  checksum?: string;
  chunks: ChunkInput[];
  createdById?: string;
}) {
  for (const chunk of input.chunks) {
    assertEmbeddingDimensions(chunk.embedding);
  }

 return prisma.$transaction(
  async (tx: Prisma.TransactionClient) => {
    const document = await tx.knowledgeDocument.create({
      data: {
        title: input.title,
        source: input.source,
        mimeType: input.mimeType,
        checksum: input.checksum,
        status: "PROCESSING",
        createdById: input.createdById,
        metadata: {
          characterCount: input.text.length,
          chunkCount: input.chunks.length,
        },
      },
    });

    await insertChunks(tx, document.id, input.chunks);

    return tx.knowledgeDocument.update({
      where: { id: document.id },
      data: { status: "READY" },
    });
  });
}
