export type Json = Record<string, unknown>
export const object = (value: unknown): Json => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {}
export const text = (value: unknown): string => typeof value === 'string' ? value : ''
export const rows = (value: unknown): Json[] => Array.isArray(value) ? value.map(object) : []

/** @returns undefined for a line that is not a JSON object. */
export function frameOf(line: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined
  } catch {
    return undefined
  }
}
