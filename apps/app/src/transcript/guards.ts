// Reading the plain JSON the host sends, shared by the transcript builders.

/** A non-null object: the host's frames and rows are read defensively, field by field. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
