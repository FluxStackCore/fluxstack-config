/**
 * @fluxstack/config — Config Schema System
 *
 * Inspirado no `config/` do Laravel:
 *  - cada arquivo de config declara um schema; `env()` só é lido AQUI, nunca no
 *    resto do app (o app lê a config, não o ambiente);
 *  - valores são convertidos e validados no boot — erro de config derruba o boot
 *    com a lista completa de problemas (fail fast), em vez de virar `undefined`;
 *  - um repositório central dá acesso por "dot notation" (`config.get('app.name')`)
 *    e permite sobrescrever em runtime (`config.set(...)`, útil em testes),
 *    como o `config()` do Laravel — só que com tipos inferidos.
 *
 * @example
 * ```ts
 * import { defineConfig, config } from '@fluxstack/config'
 *
 * const appConfig = defineConfig({
 *   name: config.string('APP_NAME', 'MyApp'),
 *   port: config.number('PORT', 3000),
 *   env: config.enum('NODE_ENV', ['development', 'production', 'test'] as const, 'development'),
 *   secret: config.string('APP_SECRET', undefined, true),   // obrigatório
 * })
 *
 * appConfig.port   // number   (tem default → nunca undefined)
 * appConfig.secret // string   (obrigatório → nunca undefined)
 * ```
 */

import { readEnv } from './env'
import { ConfigValidationError, expectation, missingMessage, oneOf, transformMessage } from './errors'
import type { ConfigErrorCode, ValidationError, ValidationResult } from './errors'
import { FALSE_VALUES, TRUE_VALUES, isPlainRecord, parseBoolean, parseJsonObject, parseList, parseNumber } from './parse'
import { isSensitiveName, redact } from './redact'

/** Tipos de campo */
export type ConfigFieldType = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'enum'

/** Definição de um campo de config */
export interface ConfigField<T = unknown> {
  /** Tipo do campo (define a conversão do valor vindo do ambiente) */
  type: ConfigFieldType
  /** Nome da variável de ambiente */
  env?: string
  /** Valor padrão */
  default?: T
  /** Obrigatório: sem valor no ambiente nem default → erro no boot */
  required?: boolean
  /** Validação customizada: `true` ok, `false` ou mensagem = erro (método → bivariante) */
  validate?(value: T): boolean | string
  /** Para `enum`: valores permitidos */
  values?: readonly T[]
  /** Descrição (documentação) */
  description?: string
  /** Transformação customizada, aplicada antes da conversão de tipo */
  transform?: (value: unknown) => T
  /**
   * Valor sensível: nunca aparece em mensagens de erro. Automático quando o nome
   * da variável contém SECRET, TOKEN, PASSWORD, PASS, KEY, PRIVATE ou CREDENTIAL.
   * Nos demais campos, só a credencial embutida em URL é escondida.
   */
  sensitive?: boolean
}

/** Campo que sempre terá valor (tem default ou é obrigatório). */
export type ValuedField<T> = ConfigField<T> & ({ default: T } | { required: true })

/** Schema de config */
export type ConfigSchema = Record<string, ConfigField>

/** Alarga literais inferidos por parâmetros `const` (3000 → number, readonly ['x'] → string[]). */
type Widen<T> =
  T extends string ? string :
  T extends number ? number :
  T extends boolean ? boolean :
  T extends readonly string[] ? string[] :
  T

/** Tipo pelo `type` declarado (campos sem genérico, ex. objetos literais sem default). */
type ByDeclaredType<F> =
  F extends { type: 'string' } ? string :
  F extends { type: 'number' } ? number :
  F extends { type: 'boolean' } ? boolean :
  F extends { type: 'array' } ? string[] :
  F extends { type: 'object' } ? Record<string, unknown> :
  unknown

/**
 * Tipo do valor de um campo:
 *  1. enum → união de `values` (literal, sem precisar de `as const`);
 *  2. genérico do campo (helper ou default), com literais alargados;
 *  3. sem genérico → pelo `type` declarado.
 */
type InferFieldType<F> =
  F extends { values: readonly (infer U)[] } ? U :
  F extends ConfigField<infer T>
    ? unknown extends T ? ByDeclaredType<F> : Widen<T>
    : unknown

/** O campo sempre terá valor? (default definido OU required: true) — sem distribuir unions. */
type FieldHasValue<F> =
  F extends { required: true } ? true :
  F extends { default: infer D } ? ([D] extends [undefined] ? false : true) :
  false

/**
 * Infere o tipo do objeto de config a partir do schema.
 * Campos com default ou obrigatórios nunca são `undefined`.
 */
export type InferConfig<T extends ConfigSchema> = {
  [K in keyof T]: FieldHasValue<T[K]> extends true
    ? InferFieldType<T[K]>
    : InferFieldType<T[K]> | undefined
}

function isSensitive(field: ConfigField): boolean {
  return field.sensitive === true || (!!field.env && isSensitiveName(field.env))
}

/**
 * Cópia de arrays e objetos literais do default. Sem isso, todas as configs do
 * mesmo schema (e cada `reload`) dividiriam o mesmo array. Instâncias de classe
 * e funções seguem por referência.
 */
function cloneDefault(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneDefault)
  if (isPlainRecord(value) && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneDefault(item)]))
  }
  return value
}

/** `expected` completa a frase "precisa ser ...". */
type CastResult = { ok: true; value: unknown } | { ok: false; expected: string }

const FALSE_LIST = [...FALSE_VALUES]
const BOOLEAN_PAIRS = [...TRUE_VALUES].map((yes, index) => `${yes}/${FALSE_LIST[index]}`)
/** `um booleano: true/false, 1/0, yes/no ou on/off` */
const BOOLEAN_HINT = `um booleano: ${BOOLEAN_PAIRS.slice(0, -1).join(', ')} ou ${BOOLEAN_PAIRS.at(-1)}`

const ok = (value: unknown): CastResult => ({ ok: true, value })
const fail = (expected: string): CastResult => ({ ok: false, expected })

/**
 * Converte o valor para o tipo do campo. Texto que não representa o tipo é
 * ERRO (antes virava `undefined`/`{}` em silêncio e o default se perdia).
 * Valores já tipados (defaults declarados no schema) passam direto.
 */
function castValue(value: unknown, type: ConfigFieldType): CastResult {
  switch (type) {
    case 'string':
      return ok(String(value))
    case 'number': {
      if (typeof value === 'number') return Number.isFinite(value) ? ok(value) : fail('um número finito')
      const num = parseNumber(String(value))
      return num === undefined ? fail('um número') : ok(num)
    }
    case 'boolean': {
      if (typeof value === 'boolean') return ok(value)
      const bool = parseBoolean(String(value))
      return bool === undefined ? fail(BOOLEAN_HINT) : ok(bool)
    }
    case 'array':
      if (Array.isArray(value)) return ok(value)
      return ok(typeof value === 'string' ? parseList(value) : [value])
    case 'object': {
      if (isPlainRecord(value)) return ok(value)
      const obj = typeof value === 'string' ? parseJsonObject(value) : undefined
      return obj === undefined ? fail('um objeto JSON') : ok(obj)
    }
    case 'enum':
      return ok(value)
  }
}

/** Um problema do campo. A chave `env` só existe quando o campo tem variável. */
function problem(fieldName: string, field: ConfigField, code: ConfigErrorCode, message: string): ValidationError {
  return field.env ? { field: fieldName, code, env: field.env, message } : { field: fieldName, code, message }
}

/**
 * Valida um valor já convertido. `origin` é a variável de onde o valor veio:
 * sem ela, a mensagem fala do campo. `wanted` é a variável a pedir quando o
 * valor falta: só quem lê o ambiente a informa.
 */
function validateField(
  fieldName: string,
  value: unknown,
  field: ConfigField,
  origin?: string,
  wanted?: string,
): ValidationError | null {
  const shown = redact(value, isSensitive(field))

  if (field.required && (value === undefined || value === null || value === '')) {
    return problem(fieldName, field, 'REQUIRED', missingMessage(fieldName, wanted))
  }

  if (value === undefined) return null

  if (field.type === 'enum' && field.values && !field.values.includes(value)) {
    return { ...problem(fieldName, field, 'NOT_ALLOWED', expectation(fieldName, origin, oneOf(field.values))), value: shown }
  }

  if (field.validate) {
    const result = field.validate(value)
    if (result === false) {
      return { ...problem(fieldName, field, 'VALIDATION_FAILED', expectation(fieldName, origin, 'não passou na validação')), value: shown }
    }
    if (typeof result === 'string') return { ...problem(fieldName, field, 'VALIDATION_FAILED', result), value: shown }
  }

  return null
}

/**
 * Carrega um schema sem lançar: devolve valores e a lista de erros.
 * `prefix` qualifica o nome do campo nas mensagens (ex.: 'server.port').
 */
function loadSchema(schema: ConfigSchema, prefix = ''): { values: Record<string, unknown>; errors: ValidationError[] } {
  const values: Record<string, unknown> = {}
  const errors: ValidationError[] = []
  const env = readEnv()

  for (const [key, field] of Object.entries(schema)) {
    const fieldName = prefix ? `${prefix}.${key}` : key
    const sensitive = isSensitive(field)
    let value: unknown
    /** A variável de onde o valor veio, se veio do ambiente. */
    let origin: string | undefined

    // 1. Ambiente (vazio conta como "não definido", como no Laravel com default)
    if (field.env) {
      const raw = env[field.env]
      if (raw !== undefined && raw !== '') {
        value = raw
        origin = field.env
      }
    }

    // 2. Default
    if (value === undefined) value = cloneDefault(field.default)

    // 3. Transform customizado
    if (value !== undefined && field.transform) {
      try {
        value = field.transform(value)
      } catch (error) {
        // A mensagem costuma citar o valor (ex.: JSON.parse)
        const detail = sensitive ? '' : `: ${redact(error instanceof Error ? error.message : String(error), false)}`
        errors.push(problem(fieldName, field, 'TRANSFORM_FAILED', transformMessage(fieldName, origin, detail)))
        continue
      }
    }

    // 4. Conversão de tipo — valor inválido é erro, não `undefined`
    if (value !== undefined && value !== null) {
      const cast = castValue(value, field.type)
      if (!cast.ok) {
        const message = expectation(fieldName, origin, `precisa ser ${cast.expected}`)
        errors.push({ ...problem(fieldName, field, 'INVALID_TYPE', message), value: redact(value, sensitive) })
        continue
      }
      value = cast.value
    } else {
      value = undefined
    }

    // 5. Validação
    const error = validateField(fieldName, value, field, origin, field.env || undefined)
    if (error) {
      errors.push(error)
      continue
    }

    values[key] = value
  }

  return { values, errors }
}

/**
 * Fronteira de tipos: o objeto foi montado em runtime a partir do schema e cada
 * campo já foi convertido e validado por `loadSchema`. O TypeScript não consegue
 * provar essa correspondência sozinho — este é o ÚNICO ponto que afirma o tipo.
 */
function asValidated<V>(values: Record<string, unknown>): V {
  return values as V
}

/** Config que pode ser recarregada em runtime */
export class ReactiveConfig<const T extends ConfigSchema> {
  private schema: T
  private config: InferConfig<T>
  private watchers: Array<(config: InferConfig<T>) => void> = []

  constructor(schema: T) {
    this.schema = schema
    this.config = this.loadConfig()
  }

  private loadConfig(): InferConfig<T> {
    const { values, errors } = loadSchema(this.schema)
    if (errors.length > 0) throw new ConfigValidationError(errors)
    return asValidated<InferConfig<T>>(values)
  }

  /** Valores atuais */
  get values(): InferConfig<T> {
    return this.config
  }

  /** Recarrega do ambiente. Se falhar, mantém a config anterior e lança. */
  reload(): InferConfig<T> {
    const newConfig = this.loadConfig()
    this.config = newConfig
    for (const watcher of this.watchers) watcher(newConfig)
    return newConfig
  }

  /** Observa recargas. Retorna a função para parar de observar. */
  watch(callback: (config: InferConfig<T>) => void): () => void {
    this.watchers.push(callback)
    return () => {
      const index = this.watchers.indexOf(callback)
      if (index > -1) this.watchers.splice(index, 1)
    }
  }

  get<K extends keyof InferConfig<T>>(key: K): InferConfig<T>[K] {
    return this.config[key]
  }

  has<K extends keyof InferConfig<T>>(key: K): boolean {
    return this.config[key] !== undefined
  }
}

/** Define e carrega uma config a partir do schema (lança se inválida). */
export function defineConfig<const T extends ConfigSchema>(schema: T): InferConfig<T> {
  return new ReactiveConfig(schema).values
}

/** Config recarregável em runtime */
export function defineReactiveConfig<const T extends ConfigSchema>(schema: T): ReactiveConfig<T> {
  return new ReactiveConfig(schema)
}

/** Valida valores contra um schema sem lançar. Não lê o ambiente: as mensagens falam do campo. */
export function validateConfig<T extends ConfigSchema>(schema: T, values: Partial<InferConfig<T>>): ValidationResult {
  const errors: ValidationError[] = []
  const given = new Map<string, unknown>(Object.entries(values))
  for (const [fieldName, field] of Object.entries(schema)) {
    const error = validateField(fieldName, given.get(fieldName), field)
    if (error) errors.push(error)
  }
  return { valid: errors.length === 0, errors }
}

/** Estende um schema (novos campos ou defaults sobrescritos). Não muta o original. */
export function extendConfig<const TBase extends ConfigSchema, const TExt extends ConfigSchema>(
  base: TBase,
  extension: TExt,
): Omit<TBase, keyof TExt> & TExt {
  return { ...base, ...extension }
}

/**
 * Carrega vários grupos de uma vez. Os erros de TODOS os grupos são reunidos
 * numa única exceção (antes só o primeiro grupo com erro aparecia).
 */
export function defineNestedConfig<const T extends Record<string, ConfigSchema>>(
  schemas: T,
): { [K in keyof T]: InferConfig<T[K]> } {
  const result: Record<string, unknown> = {}
  const errors: ValidationError[] = []
  for (const [group, schema] of Object.entries(schemas)) {
    const loaded = loadSchema(schema, group)
    result[group] = loaded.values
    errors.push(...loaded.errors)
  }
  if (errors.length > 0) throw new ConfigValidationError(errors)
  return asValidated<{ [K in keyof T]: InferConfig<T[K]> }>(result)
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers — sobrecargas preservam se o campo tem default/é obrigatório, para o
// tipo inferido não ter `| undefined` à toa.
// ─────────────────────────────────────────────────────────────────────────────

/** Assinaturas de um helper de campo: com default/obrigatório → nunca undefined. */
export interface FieldHelper<T> {
  (envVar: string): ConfigField<T>
  (envVar: string, defaultValue: T, required?: boolean): ValuedField<T>
  (envVar: string, defaultValue: undefined, required: true): ValuedField<T>
  (envVar: string, defaultValue?: T, required?: boolean): ConfigField<T>
}

/** Cria o helper de um tipo de campo (evita repetir as sobrecargas por tipo). */
function fieldHelper<T>(type: ConfigFieldType): FieldHelper<T> {
  function helper(envVar: string): ConfigField<T>
  function helper(envVar: string, defaultValue: T, required?: boolean): ValuedField<T>
  function helper(envVar: string, defaultValue: undefined, required: true): ValuedField<T>
  function helper(envVar: string, defaultValue?: T, required?: boolean): ConfigField<T>
  function helper(envVar: string, defaultValue?: T, required = false): ConfigField<T> {
    return { type, env: envVar, default: defaultValue, required }
  }
  return helper
}

export const envString: FieldHelper<string> = fieldHelper<string>('string')
export const envNumber: FieldHelper<number> = fieldHelper<number>('number')
export const envBoolean: FieldHelper<boolean> = fieldHelper<boolean>('boolean')
/** Lista separada por vírgula no ambiente. */
export const envArray: FieldHelper<string[]> = fieldHelper<string[]>('array')

/** Objeto JSON no ambiente; `T` descreve a forma esperada. */
export function envObject<T extends Record<string, unknown> = Record<string, unknown>>(envVar: string): ConfigField<T>
export function envObject<T extends Record<string, unknown> = Record<string, unknown>>(envVar: string, defaultValue: T, required?: boolean): ValuedField<T>
export function envObject<T extends Record<string, unknown> = Record<string, unknown>>(envVar: string, defaultValue: undefined, required: true): ValuedField<T>
export function envObject<T extends Record<string, unknown> = Record<string, unknown>>(envVar: string, defaultValue?: T, required?: boolean): ConfigField<T>
export function envObject<T extends Record<string, unknown>>(envVar: string, defaultValue?: T, required = false): ConfigField<T> {
  return { type: 'object', env: envVar, default: defaultValue, required }
}

export function envEnum<const T extends readonly string[]>(envVar: string, values: T): ConfigField<T[number]> & { values: T }
export function envEnum<const T extends readonly string[]>(envVar: string, values: T, defaultValue: T[number], required?: boolean): ValuedField<T[number]> & { values: T }
export function envEnum<const T extends readonly string[]>(envVar: string, values: T, defaultValue: undefined, required: true): ValuedField<T[number]> & { values: T }
export function envEnum<const T extends readonly string[]>(envVar: string, values: T, defaultValue?: T[number], required?: boolean): ConfigField<T[number]> & { values: T }
export function envEnum<const T extends readonly string[]>(
  envVar: string,
  values: T,
  defaultValue?: T[number],
  required = false,
): ConfigField<T[number]> & { values: T } {
  return { type: 'enum', env: envVar, values, default: defaultValue, required }
}

/** Atalhos: `config.string(...)`, `config.number(...)` etc. */
export const config = {
  string: envString,
  number: envNumber,
  boolean: envBoolean,
  array: envArray,
  object: envObject,
  enum: envEnum,
}
