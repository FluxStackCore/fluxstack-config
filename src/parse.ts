/**
 * @fluxstack/config — Conversão de texto de ambiente
 *
 * Fonte única das regras de conversão, usada tanto pelo schema (onde valor
 * inválido é erro) quanto pelo `env.get` (onde valor inválido cai no default).
 * Cada função devolve `undefined` quando o texto não representa o tipo.
 */

export const TRUE_VALUES: ReadonlySet<string> = new Set(['true', '1', 'yes', 'on'])
export const FALSE_VALUES: ReadonlySet<string> = new Set(['false', '0', 'no', 'off'])

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Número finito; texto vazio ou inválido → undefined. */
export function parseNumber(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : undefined
}

/** true/1/yes/on ou false/0/no/off (sem diferenciar maiúsculas); outro → undefined. */
export function parseBoolean(text: string): boolean | undefined {
  const normalized = text.trim().toLowerCase()
  if (TRUE_VALUES.has(normalized)) return true
  if (FALSE_VALUES.has(normalized)) return false
  return undefined
}

/** Lista separada por vírgula, sem itens vazios. */
export function parseList(text: string): string[] {
  return text.split(',').map(item => item.trim()).filter(Boolean)
}

/** Objeto JSON; JSON inválido ou que não é objeto → undefined. */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    return isPlainRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}
