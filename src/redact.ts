/**
 * @fluxstack/config — Segredos fora das mensagens de erro
 */

import { isPlainRecord } from './parse'

const SENSITIVE_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|PASS|KEY|PRIVATE|CREDENTIAL)/i
const MASK = '[redacted]'

/** O nome da variável indica que o valor inteiro é segredo? */
export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name)
}

/**
 * Valor como pode aparecer numa mensagem. Sensível → some inteiro. Senão, some
 * só a credencial embutida em URL (`postgres://user:senha@host`, `?password=`):
 * DATABASE_URL e REDIS_URL não têm nome de segredo, mas carregam um. Pega
 * também URL malformada, que é justamente a que cai em erro de validação.
 */
export function redact(value: unknown, sensitive: boolean): unknown {
  if (sensitive) return MASK
  if (typeof value === 'string') {
    return value
      .replace(/([a-z][\w+.-]*:\/*).*@/is, `$1${MASK}@`)
      .replace(/([?&;\s][\w-]*(?:secret|token|password|passwd|pwd|key)=)[^&;\s]*/gi, `$1${MASK}`)
  }
  if (Array.isArray(value)) return value.map(item => redact(item, false))
  if (isPlainRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, isSensitiveName(k))]))
  return value
}
