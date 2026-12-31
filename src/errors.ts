/**
 * @fluxstack/config — Erros de configuração
 *
 * O texto é para pessoas e pode mudar de uma versão para outra. Programas decidem
 * pelo `code`, que não muda.
 */

/** O que houve com o campo. */
export type ConfigErrorCode =
  /** Obrigatório e sem valor. */
  | 'REQUIRED'
  /** O valor não é do tipo do campo (número, booleano, objeto JSON). */
  | 'INVALID_TYPE'
  /** Fora da lista de valores aceitos. */
  | 'NOT_ALLOWED'
  /** Recusado pelo `validate` do campo. */
  | 'VALIDATION_FAILED'
  /** O `transform` do campo lançou. */
  | 'TRANSFORM_FAILED'

/** Um problema de configuração */
export interface ValidationError {
  /** Caminho do campo (`server.port`); em `env.require` e `env.validate`, o nome da variável. */
  field: string
  /** Texto para pessoas. */
  message: string
  /** Valor recebido, já sem segredos. */
  value?: unknown
  /** Código estável do problema. */
  code: ConfigErrorCode
  /** Variável de ambiente do campo, quando ele tem uma. */
  env?: string
}

/** Resultado de validação */
export interface ValidationResult {
  valid: boolean
  errors: ValidationError[]
  warnings?: string[]
}

/** Erro de configuração: carrega a lista completa de problemas. */
export class ConfigValidationError extends Error {
  /** Reconhece o erro mesmo entre cópias do pacote, onde `instanceof` falha. */
  readonly code = 'CONFIG_INVALID'

  constructor(public readonly errors: ValidationError[]) {
    super(
      `Configuração inválida:\n${errors.map(formatError).join('\n')}\n\n` +
      `O que fazer: confira as variáveis de ambiente ou o arquivo .env.`,
    )
    this.name = 'ConfigValidationError'
  }
}

function formatError(e: ValidationError): string {
  return `  - ${e.message}${e.value !== undefined ? `; valor recebido: ${JSON.stringify(e.value)}` : ''}`
}

/** O campo só é citado quando o nome dele diz algo além do da variável. */
const inField = (field: string, env: string) => (env === field ? '' : ` (campo '${field}')`)

/**
 * `PORT precisa ser um número (campo 'server.port')`. `origin` é a variável de
 * onde o valor veio; sem ela (padrão do schema, valor passado na chamada), a
 * mensagem fala do campo.
 */
export function expectation(field: string, origin: string | undefined, what: string): string {
  return origin === undefined ? `O campo '${field}' ${what}` : `${origin} ${what}${inField(field, origin)}`
}

export function missingMessage(field: string, env: string | undefined): string {
  return env === undefined
    ? `O campo '${field}' é obrigatório e está sem valor`
    : `Falta a variável de ambiente ${env}${inField(field, env)}`
}

export function transformMessage(field: string, origin: string | undefined, detail: string): string {
  return origin === undefined
    ? `O transform do campo '${field}' falhou${detail}`
    : `O transform de ${origin} falhou${inField(field, origin)}${detail}`
}

export const oneOf = (values: readonly unknown[]) => `precisa ser um destes valores: ${values.join(', ')}`
