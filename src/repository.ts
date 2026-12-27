/**
 * @fluxstack/config — Repositório de configuração (o `config()` do Laravel)
 *
 * Junta os grupos de config já carregados num único ponto de acesso, com
 * "dot notation" tipada:
 *
 * ```ts
 * export const config = createConfigRepository({ app: appConfig, server: serverConfig })
 *
 * config.get('app.name')              // string
 * config.get('server.cors.origins')   // string[]
 * config.get('server.timeout', 30)    // fallback quando o valor é undefined
 * config.has('database.url')          // boolean
 * config.set('app.debug', true)       // sobrescreve em runtime (testes)
 * config.all()                        // tudo
 * ```
 *
 * Como no Laravel, `set` altera só o repositório em memória (não o ambiente) e
 * é pensado para testes/bootstrapping. `reset()` desfaz todos os `set`.
 */

type Primitive = string | number | boolean | bigint | symbol | null | undefined
type Depth = [never, 0, 1, 2, 3, 4, 5]

/** Caminhos "a.b.c" de um objeto (arrays e funções são folhas). Profundidade máx. 6. */
export type ConfigPath<T, D extends number = 6> = [D] extends [never]
  ? never
  : T extends Primitive | readonly unknown[] | ((...args: never[]) => unknown)
    ? never
    : {
        [K in keyof T & string]:
          | K
          | (NonNullable<T[K]> extends Primitive | readonly unknown[] | ((...args: never[]) => unknown)
              ? never
              : `${K}.${ConfigPath<NonNullable<T[K]>, Depth[D]>}`)
      }[keyof T & string]

/** Tipo do valor num caminho "a.b.c". */
export type ConfigPathValue<T, P extends string> =
  P extends `${infer Head}.${infer Rest}`
    ? Head extends keyof T
      ? ConfigPathValue<NonNullable<T[Head]>, Rest> | (undefined extends T[Head] ? undefined : never)
      : undefined
    : P extends keyof T
      ? T[P]
      : undefined

export interface ConfigRepository<T extends Record<string, unknown>> {
  /** Valor no caminho. */
  get<P extends ConfigPath<T>>(path: P): ConfigPathValue<T, P>
  /** Valor no caminho, ou `fallback` quando for `undefined`. */
  get<P extends ConfigPath<T>>(path: P, fallback: NonNullable<ConfigPathValue<T, P>>): NonNullable<ConfigPathValue<T, P>>
  /** Existe valor (não `undefined`) no caminho? */
  has(path: ConfigPath<T>): boolean
  /** Sobrescreve um valor em memória (testes/bootstrapping). */
  set<P extends ConfigPath<T>>(path: P, value: ConfigPathValue<T, P>): void
  /** Desfaz todos os `set`, voltando aos valores originais. */
  reset(): void
  /** Todos os grupos (não mutar: use `set`). */
  all(): T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Caminhos já quebrados em partes (get/has/set são chamados com os mesmos caminhos). */
const splitCache = new Map<string, readonly string[]>()
function splitPath(path: string): readonly string[] {
  let parts = splitCache.get(path)
  if (!parts) {
    parts = path.split('.')
    if (splitCache.size < 1000) splitCache.set(path, parts)
  }
  return parts
}

function readPath(root: Record<string, unknown>, path: string): unknown {
  let current: unknown = root
  for (const part of splitPath(path)) {
    if (!isRecord(current)) return undefined
    current = current[part]
  }
  return current
}

/**
 * Cópia no caminho: devolve um novo objeto com `value` em `parts`, recriando só
 * os objetos do caminho. O original nunca é mutado.
 */
function writePath<O extends Record<string, unknown>>(obj: O, parts: readonly string[], value: unknown): O {
  const [head, ...rest] = parts
  if (head === undefined) return obj
  const child = obj[head]
  const next = rest.length === 0 ? value : writePath(isRecord(child) ? child : {}, rest, value)
  return { ...obj, [head]: next }
}

class Repository<T extends Record<string, unknown>> implements ConfigRepository<T> {
  private current: T

  constructor(private readonly original: T) {
    this.current = original
  }

  get<P extends ConfigPath<T>>(path: P): ConfigPathValue<T, P>
  get<P extends ConfigPath<T>>(path: P, fallback: NonNullable<ConfigPathValue<T, P>>): NonNullable<ConfigPathValue<T, P>>
  get(path: string, fallback?: unknown): unknown {
    const value = readPath(this.current, path)
    return value === undefined ? fallback : value
  }

  has(path: ConfigPath<T>): boolean {
    return readPath(this.current, path) !== undefined
  }

  set<P extends ConfigPath<T>>(path: P, value: ConfigPathValue<T, P>): void {
    this.current = writePath(this.current, splitPath(path), value)
  }

  reset(): void {
    this.current = this.original
  }

  all(): T {
    return this.current
  }
}

/**
 * Cria o repositório central a partir dos grupos já carregados
 * (resultados de `defineConfig` / `defineNestedConfig`). Os objetos passados
 * não são copiados nem mutados: `set` cria cópias só no caminho alterado.
 */
export function createConfigRepository<T extends Record<string, unknown>>(groups: T): ConfigRepository<T> {
  return new Repository(groups)
}
