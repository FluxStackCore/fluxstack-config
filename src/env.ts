/**
 * @fluxstack/config — Variáveis de ambiente
 *
 * Como o `env()` do Laravel: deve ser usado DENTRO dos arquivos de config.
 * O resto do app lê a config já validada, não o ambiente.
 *
 * - Leitura dinâmica (Bun.env → process.env): evita que o bundler "congele"
 *   valores de ambiente no build.
 * - Sem cache: cada leitura reflete o ambiente atual.
 * - `loadEnvFile()` carrega um `.env` em runtimes que não fazem isso sozinhos
 *   (Node); no Bun o `.env` já é carregado automaticamente.
 *
 * @example
 * ```ts
 * import { env } from '@fluxstack/config'
 *
 * env.get('PORT', 3000)     // number
 * env.get('DEBUG', false)   // boolean
 * env.get('TAGS', ['api'])  // string[]
 * env.get('NAME')           // string | undefined
 * ```
 */

import { ConfigValidationError, expectation, missingMessage, oneOf } from './errors'
import { isPlainRecord, parseBoolean, parseJsonObject, parseList, parseNumber } from './parse'
import { isSensitiveName, redact } from './redact'

type EnvRecord = Record<string, string | undefined>

/** O que este módulo lê do escopo global (Bun e/ou Node). */
interface EnvHost {
  Bun?: { env?: EnvRecord }
  process?: { env?: EnvRecord }
}

/** `globalThis` visto só pelas propriedades usadas — atribuição, sem cast. */
const host: EnvHost = globalThis

/** Lê o ambiente atual (Bun.env, senão process.env). */
export function readEnv(): EnvRecord {
  return host.Bun?.env ?? host.process?.env ?? {}
}

/** Valor bruto não vazio, ou undefined. */
function raw(key: string): string | undefined {
  const value = readEnv()[key]
  return value === undefined || value === '' ? undefined : value
}

/** Leitor tipado: o tipo do retorno segue o tipo do default. */
export interface EnvGetter {
  (key: string): string | undefined
  (key: string, defaultValue: string): string
  (key: string, defaultValue: number): number
  (key: string, defaultValue: boolean): boolean
  (key: string, defaultValue: string[]): string[]
  (key: string, defaultValue: Record<string, unknown>): Record<string, unknown>
  /** Assinatura da 1.0: `env.get<string>('X')` ou default de tipo união. */
  <T>(key: string, defaultValue?: T): T
}

/** Cria um leitor para um prefixo ('' = sem prefixo). Inválido → default. */
function createGetter(prefix: string): EnvGetter {
  function get(key: string): string | undefined
  function get(key: string, defaultValue: string): string
  function get(key: string, defaultValue: number): number
  function get(key: string, defaultValue: boolean): boolean
  function get(key: string, defaultValue: string[]): string[]
  function get(key: string, defaultValue: Record<string, unknown>): Record<string, unknown>
  function get<T>(key: string, defaultValue?: T): T
  function get(key: string, defaultValue?: unknown): unknown {
    const value = raw(prefix + key)
    if (value === undefined) return defaultValue
    if (typeof defaultValue === 'number') return parseNumber(value) ?? defaultValue
    if (typeof defaultValue === 'boolean') return parseBoolean(value) ?? defaultValue
    if (Array.isArray(defaultValue)) return parseList(value)
    if (isPlainRecord(defaultValue)) return parseJsonObject(value) ?? defaultValue
    return value
  }
  return get
}

/** Aspa que fecha o valor: não escapada e seguida só de espaços ou `# comentário`. */
function closingQuote(text: string, quote: string): number {
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) {
    const escaped = quote === '"' && text[i - 1] === '\\'
    if (!escaped && /^\s*(#.*)?$/.test(text.slice(i + 1))) return i
  }
  return -1
}

/**
 * Lê um valor que começa com aspas. `lines` são as linhas restantes, a primeira
 * já sem o `KEY=` nem a aspa inicial. Devolve undefined se as aspas não fecham.
 */
function readQuoted(lines: string[], quote: string): { value: string; used: number } | undefined {
  const [first = ''] = lines
  const end = closingQuote(first, quote)
  if (end !== -1) return { value: first.slice(0, end), used: 1 }
  // `"C:\dir\"`: a barra é do valor, não um escape
  if (first.endsWith(quote)) return { value: first.slice(0, -1), used: 1 }

  // Várias linhas (chave PEM, JSON). A primeira aspa encontrada tem que fechar
  // o valor; senão ela é de outra variável e a inicial ficou aberta por engano.
  for (let n = 1; n < lines.length; n++) {
    const line = (lines[n] ?? '').trimEnd()
    const firstQuote = line.search(quote === '"' ? /(?<!\\)"/ : /'/)
    if (firstQuote === -1) continue
    const close = closingQuote(line, quote)
    if (close !== firstQuote) return undefined
    return { value: [...lines.slice(0, n), line.slice(0, close)].join('\n'), used: n + 1 }
  }
  return undefined
}

/**
 * Faz o parse de um conteúdo no formato `.env`: KEY=valor, `export`, comentários
 * e aspas (com comentário depois delas e valor em várias linhas).
 */
export function parseEnvFile(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim()
    if (!line || line.startsWith('#')) continue
    const assignment = line.startsWith('export ') ? line.slice(7).trim() : line
    const eq = assignment.indexOf('=')
    if (eq <= 0) continue
    const key = assignment.slice(0, eq).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) continue
    let value = assignment.slice(eq + 1).trim()
    const quote = value[0]
    const quoted = quote === '"' || quote === "'" ? readQuoted([value.slice(1), ...lines.slice(i + 1)], quote) : undefined
    if (quoted) {
      value = quoted.value
      if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"')
      i += quoted.used - 1
    } else {
      // comentário no fim da linha só fora de aspas: `KEY=valor # nota`
      const hash = value.search(/\s#/)
      if (hash !== -1) value = value.slice(0, hash).trim()
    }
    out[key] = value
  }
  return out
}

export interface LoadEnvFileOptions {
  /** Caminho do arquivo. Default: '.env' no diretório atual. */
  path?: string
  /** Sobrescreve variáveis que já existem no ambiente. Default: false (o ambiente real vence). */
  override?: boolean
}

/**
 * Carrega um `.env` no `process.env` e retorna as chaves aplicadas.
 * Arquivo inexistente não é erro (retorna []). Por padrão o ambiente real vence,
 * como no dotenv do Laravel: variáveis do sistema/deploy não são sobrescritas.
 */
export async function loadEnvFile(options: LoadEnvFileOptions = {}): Promise<string[]> {
  const target = host.process?.env
  if (!target) return []
  const { readFile } = await import('node:fs/promises')
  let content: string
  try {
    content = await readFile(options.path ?? '.env', 'utf8')
  } catch {
    return []
  }
  const applied: string[] = []
  for (const [key, value] of Object.entries(parseEnvFile(content))) {
    if (!options.override && target[key] !== undefined) continue
    target[key] = value
    applied.push(key)
  }
  return applied
}

/** Todas as variáveis não vazias, opcionalmente filtradas e sem o prefixo. */
function collect(prefix: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(readEnv())) {
    if (value !== undefined && value !== '' && key.startsWith(prefix)) result[key.slice(prefix.length)] = value
  }
  return result
}

/** API de variáveis de ambiente */
export const env = {
  /** Lê uma variável; o tipo segue o default. Ausente, vazia ou inválida → default. */
  get: createGetter(''),

  /** A variável existe e não está vazia? */
  has: (key: string): boolean => raw(key) !== undefined,

  /** Todas as variáveis definidas (não vazias). */
  all: (): Record<string, string> => collect(''),

  /** Lança se alguma das variáveis estiver ausente. */
  require(keys: string[]): void {
    const missing = keys.filter(key => raw(key) === undefined)
    if (missing.length > 0) {
      throw new ConfigValidationError(
        missing.map(key => ({ field: key, env: key, code: 'REQUIRED', message: missingMessage(key, key) })),
      )
    }
  },

  /** Lança se a variável tiver valor fora da lista. */
  validate(key: string, validValues: string[]): void {
    const value = raw(key)
    if (value !== undefined && !validValues.includes(value)) {
      throw new ConfigValidationError([{
        field: key,
        env: key,
        code: 'NOT_ALLOWED',
        message: expectation(key, key, oneOf(validValues)),
        value: redact(value, isSensitiveName(key)),
      }])
    }
  },

  /** @deprecated Não há mais cache — cada leitura é do ambiente atual. Mantido por compatibilidade. */
  clearCache(): void { /* no-op */ },
}

/**
 * Acesso com prefixo.
 * @example
 * const db = createNamespace('DATABASE_')
 * db.get('URL') // lê DATABASE_URL
 */
export function createNamespace(prefix: string) {
  return {
    get: createGetter(prefix),
    has: (key: string): boolean => raw(prefix + key) !== undefined,
    all: (): Record<string, string> => collect(prefix),
  }
}

export default env
