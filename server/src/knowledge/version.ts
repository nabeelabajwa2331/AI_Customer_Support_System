/** Version number stored in a document's metadata (1 when absent). */
export function versionOf(metadata: unknown): number {
  if (typeof metadata === 'object' && metadata !== null && 'version' in metadata) {
    const value = (metadata as { version: unknown }).version;
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  }
  return 1;
}
