// Mensagens em português, dizendo a variável e o que se espera dela, e um código
// estável em cada erro: é por ele, e não pelo texto, que um programa decide.
import { describe, it, expect, afterEach } from 'vitest'
import { ConfigValidationError, config, defineConfig, defineNestedConfig, env, validateConfig } from '../src/index'
import type { ConfigErrorCode, ValidationError } from '../src/index'

const touched = new Set<string>()
function setEnv(key: string, value: string) { touched.add(key); process.env[key] = value }
afterEach(() => { for (const k of touched) delete process.env[k]; touched.clear() })

function thrownBy(fn: () => unknown): ConfigValidationError {
  try {
    fn()
  } catch (error) {
    if (error instanceof ConfigValidationError) return error
    throw error
  }
  return expect.unreachable('deveria ter lançado')
}

/** Só o que não muda entre versões: campo, código e variável. */
const stable = ({ field, code, env: variable }: ValidationError) => ({ field, code, env: variable })

/** Um schema com um problema de cada tipo, vindos do ambiente. */
function everyProblem(): ConfigValidationError {
  setEnv('__PT_PORT', 'abc')
  setEnv('__PT_DEBUG', 'sim')
  setEnv('__PT_LIMITS', '{aberto')
  setEnv('__PT_MODE', 'staging')
  setEnv('__PT_EVEN', '5')
  setEnv('__PT_RANGE', '70000')
  setEnv('__PT_JSON', 'não é json')
  return thrownBy(() => defineNestedConfig({
    app: {
      key: config.string('__PT_APP_KEY', undefined, true),
      solto: { type: 'string', required: true },
      port: config.number('__PT_PORT', 3000),
      debug: config.boolean('__PT_DEBUG', false),
      limits: config.object('__PT_LIMITS', {}),
      mode: config.enum('__PT_MODE', ['development', 'production'], 'development'),
      even: { ...config.number('__PT_EVEN', 2), validate: (v: number) => v % 2 === 0 },
      range: { ...config.number('__PT_RANGE', 80), validate: (v: number) => v <= 65535 || '__PT_RANGE precisa estar entre 1 e 65535' },
      json: { ...config.string('__PT_JSON', ''), transform: () => { throw new Error('quebrou') } },
    },
  }))
}

describe('mensagens em português', () => {
  it('cada problema diz a variável, o que se espera dela e o valor que veio', () => {
    expect(everyProblem().message).toBe([
      'Configuração inválida:',
      "  - Falta a variável de ambiente __PT_APP_KEY (campo 'app.key')",
      "  - O campo 'app.solto' é obrigatório e está sem valor",
      `  - __PT_PORT precisa ser um número (campo 'app.port'); valor recebido: "abc"`,
      `  - __PT_DEBUG precisa ser um booleano: true/false, 1/0, yes/no ou on/off (campo 'app.debug'); valor recebido: "sim"`,
      `  - __PT_LIMITS precisa ser um objeto JSON (campo 'app.limits'); valor recebido: "{aberto"`,
      `  - __PT_MODE precisa ser um destes valores: development, production (campo 'app.mode'); valor recebido: "staging"`,
      "  - __PT_EVEN não passou na validação (campo 'app.even'); valor recebido: 5",
      '  - __PT_RANGE precisa estar entre 1 e 65535; valor recebido: 70000',
      "  - O transform de __PT_JSON falhou (campo 'app.json'): quebrou",
      '',
      'O que fazer: confira as variáveis de ambiente ou o arquivo .env.',
    ].join('\n'))
  })

  it('valor que não veio do ambiente (o padrão do schema): a mensagem fala do campo, sem culpar a variável', () => {
    const error = thrownBy(() => defineConfig({
      port: { type: 'number', env: '__PT_UNSET', default: Number.NaN },
      mode: { type: 'enum', env: '__PT_UNSET', values: ['a', 'b'], default: 'c' },
      even: { type: 'number', default: 3, validate: (v: number) => v % 2 === 0 },
      json: { type: 'string', env: '__PT_UNSET', default: 'x', transform: () => { throw new Error('quebrou') } },
    }))
    expect(error.errors.map(e => e.message)).toEqual([
      "O campo 'port' precisa ser um número finito",
      "O campo 'mode' precisa ser um destes valores: a, b",
      "O campo 'even' não passou na validação",
      "O transform do campo 'json' falhou: quebrou",
    ])
  })

  it('campo obrigatório que fica sem valor ao carregar (padrão vazio, variável só com espaços): diz a variável a definir', () => {
    setEnv('__PT_BRANCO', '   ')
    const error = thrownBy(() => defineConfig({
      vazio: config.string('__PT_UNSET', '', true),
      branco: { ...config.string('__PT_BRANCO', undefined, true), transform: (v: unknown) => String(v).trim() },
    }))
    expect(error.errors.map(e => e.message)).toEqual([
      "Falta a variável de ambiente __PT_UNSET (campo 'vazio')",
      "Falta a variável de ambiente __PT_BRANCO (campo 'branco')",
    ])
  })

  it('nenhuma mensagem do pacote fica em inglês', () => {
    setEnv('__PT_SECRET_KEY', 'abc')
    const messages = [
      everyProblem().message,
      thrownBy(() => defineConfig({ key: config.number('__PT_SECRET_KEY', 1) })).message,
      thrownBy(() => env.require(['__PT_FALTA'])).message,
      thrownBy(() => env.validate('__PT_MODE', ['a'])).message,
      ...validateConfig({ name: config.string('__PT_NAME', undefined, true) }, {}).errors.map(e => e.message),
    ]
    for (const message of messages) {
      expect(message).not.toMatch(/\b(?:field|required|expected|must be|failed|please|got|redacted|invalid|missing|valid values)\b/i)
    }
  })

  it('segredo sai como [oculto], no texto e em `value`', () => {
    setEnv('__PT_API_TOKEN', 's3nh4')
    setEnv('__PT_DATABASE_URL', 'postgres://user:s3nh4@db:5432/app')
    const error = thrownBy(() => defineConfig({
      token: config.number('__PT_API_TOKEN', 1),
      url: config.number('__PT_DATABASE_URL', 1),
    }))
    expect(error.message).toContain(`__PT_API_TOKEN precisa ser um número (campo 'token'); valor recebido: "[oculto]"`)
    expect(error.message).toContain('valor recebido: "postgres://[oculto]@db:5432/app"')
    expect(error.message).not.toContain('s3nh4')
    expect(error.errors.map(e => e.value)).toEqual(['[oculto]', 'postgres://[oculto]@db:5432/app'])
  })
})

describe('código estável', () => {
  it('o erro leva `code`, e cada problema o seu, com a variável em `env`', () => {
    const error = everyProblem()
    expect(error.code).toBe('CONFIG_INVALID')
    expect(error.name).toBe('ConfigValidationError')
    expect(error.errors.map(stable)).toEqual([
      { field: 'app.key', code: 'REQUIRED', env: '__PT_APP_KEY' },
      { field: 'app.solto', code: 'REQUIRED', env: undefined },
      { field: 'app.port', code: 'INVALID_TYPE', env: '__PT_PORT' },
      { field: 'app.debug', code: 'INVALID_TYPE', env: '__PT_DEBUG' },
      { field: 'app.limits', code: 'INVALID_TYPE', env: '__PT_LIMITS' },
      { field: 'app.mode', code: 'NOT_ALLOWED', env: '__PT_MODE' },
      { field: 'app.even', code: 'VALIDATION_FAILED', env: '__PT_EVEN' },
      { field: 'app.range', code: 'VALIDATION_FAILED', env: '__PT_RANGE' },
      { field: 'app.json', code: 'TRANSFORM_FAILED', env: '__PT_JSON' },
    ])
  })

  it('campo sem variável não ganha a chave `env`', () => {
    const [problem] = thrownBy(() => defineConfig({ solto: { type: 'string', required: true } })).errors
    expect(problem && 'env' in problem).toBe(false)
  })

  it('validateConfig devolve os mesmos códigos, sem lançar', () => {
    const schema = {
      name: config.string('__PT_NAME', undefined, true),
      mode: config.enum('__PT_MODE2', ['a', 'b'], 'a'),
    }
    // @ts-expect-error 'c' não está na lista: é o valor errado que o teste quer
    const result = validateConfig(schema, { mode: 'c' })
    // Os valores foram passados na chamada: nenhuma mensagem manda mexer no ambiente.
    expect(result.errors).toEqual([
      { field: 'name', code: 'REQUIRED', env: '__PT_NAME', message: "O campo 'name' é obrigatório e está sem valor" },
      { field: 'mode', code: 'NOT_ALLOWED', env: '__PT_MODE2', message: "O campo 'mode' precisa ser um destes valores: a, b", value: 'c' },
    ])
  })

  it('env.require e env.validate lançam o mesmo erro, com os mesmos códigos', () => {
    setEnv('__PT_TEM', 'x')
    setEnv('__PT_MODE', 'staging')
    const missing = thrownBy(() => env.require(['__PT_TEM', '__PT_FALTA_A', '__PT_FALTA_B']))
    expect(missing.code).toBe('CONFIG_INVALID')
    expect(missing.errors.map(stable)).toEqual([
      { field: '__PT_FALTA_A', code: 'REQUIRED', env: '__PT_FALTA_A' },
      { field: '__PT_FALTA_B', code: 'REQUIRED', env: '__PT_FALTA_B' },
    ])
    expect(missing.message).toBe([
      'Configuração inválida:',
      '  - Falta a variável de ambiente __PT_FALTA_A',
      '  - Falta a variável de ambiente __PT_FALTA_B',
      '',
      'O que fazer: confira as variáveis de ambiente ou o arquivo .env.',
    ].join('\n'))

    const invalid = thrownBy(() => env.validate('__PT_MODE', ['dev', 'prod']))
    expect(invalid.errors.map(stable)).toEqual([{ field: '__PT_MODE', code: 'NOT_ALLOWED', env: '__PT_MODE' }])
    expect(invalid.message).toContain('  - __PT_MODE precisa ser um destes valores: dev, prod; valor recebido: "staging"')
  })

  it('quem monta o erro à mão escolhe o código entre os que existem', () => {
    const code: ConfigErrorCode = 'REQUIRED'
    const error = new ConfigValidationError([{ field: 'x', code, message: 'Falta x' }])
    expect(error.message).toContain('  - Falta x')
    // @ts-expect-error código que não existe
    const wrong: ConfigErrorCode = 'OUTRO'
    expect(wrong).toBe('OUTRO')
  })
})
