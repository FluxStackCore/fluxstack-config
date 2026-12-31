// Cobertura ampliada: comportamento que não tinha teste.
import { describe, it, expect, expectTypeOf, afterEach } from 'vitest'
import {
  defineConfig,
  defineReactiveConfig,
  defineNestedConfig,
  extendConfig,
  validateConfig,
  config,
  env,
  createNamespace,
  createConfigRepository,
  ConfigValidationError,
} from '../src/index'
import { parseBoolean, parseJsonObject, parseList, parseNumber } from '../src/parse'

const touched = new Set<string>()
function setEnv(key: string, value: string) { touched.add(key); process.env[key] = value }
afterEach(() => { for (const k of touched) delete process.env[k]; touched.clear() })

function errorsOf(fn: () => unknown): string[] {
  try {
    fn()
  } catch (err) {
    if (err instanceof ConfigValidationError) return err.errors.map(e => e.message)
    throw err
  }
  return []
}

describe('parse (fonte única das regras de conversão)', () => {
  it('parseNumber', () => {
    expect(parseNumber('0')).toBe(0)
    expect(parseNumber(' -1.5 ')).toBe(-1.5)
    expect(parseNumber('1e3')).toBe(1000)
    expect(parseNumber('')).toBeUndefined()
    expect(parseNumber('   ')).toBeUndefined()
    expect(parseNumber('12px')).toBeUndefined()
    expect(parseNumber('Infinity')).toBeUndefined()
    expect(parseNumber('NaN')).toBeUndefined()
  })

  it('parseBoolean', () => {
    for (const t of ['true', 'TRUE', ' yes ', '1', 'On']) expect(parseBoolean(t)).toBe(true)
    for (const f of ['false', 'No', '0', 'OFF']) expect(parseBoolean(f)).toBe(false)
    for (const x of ['', 'tru', 'enabled', '2']) expect(parseBoolean(x)).toBeUndefined()
  })

  it('parseList e parseJsonObject', () => {
    expect(parseList(' a, b ,,c ,')).toEqual(['a', 'b', 'c'])
    expect(parseList('')).toEqual([])
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 })
    expect(parseJsonObject('[1,2]')).toBeUndefined()
    expect(parseJsonObject('null')).toBeUndefined()
    expect(parseJsonObject('{x')).toBeUndefined()
  })
})

describe('carregamento de campos', () => {
  it('env vazio conta como não definido: usa default; obrigatório sem default falha', () => {
    setEnv('__EMPTY_A', '')
    setEnv('__EMPTY_B', '')
    const c = defineConfig({ a: config.string('__EMPTY_A', 'def') })
    expect(c.a).toBe('def')
    expect(errorsOf(() => defineConfig({ b: config.string('__EMPTY_B', undefined, true) })))
      .toEqual(["Falta a variável de ambiente __EMPTY_B (campo 'b')"])
  })

  it('número: aceita 0, negativo e notação científica; recusa infinito', () => {
    setEnv('__N0', '0'); setEnv('__N1', '-2.5'); setEnv('__N2', '2e2'); setEnv('__N3', 'Infinity')
    expect(defineConfig({ a: config.number('__N0', 9), b: config.number('__N1', 9), c: config.number('__N2', 9) }))
      .toEqual({ a: 0, b: -2.5, c: 200 })
    expect(errorsOf(() => defineConfig({ d: config.number('__N3', 9) }))[0]).toMatch(/^__N3 precisa ser um número/)
  })

  it('booleano: sem diferenciar maiúsculas nem espaços', () => {
    setEnv('__B1', ' YES ')
    expect(defineConfig({ b: config.boolean('__B1', false) }).b).toBe(true)
  })

  it('array: lista do ambiente e default passam; itens vazios somem', () => {
    setEnv('__ARR', 'x, y,,z')
    const c = defineConfig({ a: config.array('__ARR', []), b: config.array('__ARR_NONE', ['d']) })
    expect(c).toEqual({ a: ['x', 'y', 'z'], b: ['d'] })
  })

  it('enum: valor válido passa; inválido lista as opções', () => {
    setEnv('__ENUM_OK', 'prod'); setEnv('__ENUM_BAD', 'staging')
    expect(defineConfig({ e: config.enum('__ENUM_OK', ['dev', 'prod'] as const, 'dev') }).e).toBe('prod')
    expect(errorsOf(() => defineConfig({ e: config.enum('__ENUM_BAD', ['dev', 'prod'] as const, 'dev') })))
      .toEqual(["__ENUM_BAD precisa ser um destes valores: dev, prod (campo 'e')"])
  })

  it('validate: mensagem própria ou genérica', () => {
    setEnv('__V1', '70000'); setEnv('__V2', '5')
    const port = { ...config.number('__V1', 3000), validate: (v: number) => v <= 65535 || 'porta fora do intervalo' }
    const even = { ...config.number('__V2', 2), validate: (v: number) => v % 2 === 0 }
    expect(errorsOf(() => defineConfig({ port }))).toEqual(['porta fora do intervalo'])
    expect(errorsOf(() => defineConfig({ even }))).toEqual(["__V2 não passou na validação (campo 'even')"])
  })

  it('transform: aplicado ao ambiente e ao default; erro vira mensagem', () => {
    setEnv('__TR', 'abc')
    const up = (v: unknown) => String(v).toUpperCase()
    const c = defineConfig({
      a: { ...config.string('__TR', 'x'), transform: up },
      b: { ...config.string('__TR_NONE', 'def'), transform: up },
    })
    expect(c).toEqual({ a: 'ABC', b: 'DEF' })
    const boom = { ...config.string('__TR', 'x'), transform: () => { throw new Error('quebrou') } }
    expect(errorsOf(() => defineConfig({ boom }))).toEqual(["O transform de __TR falhou (campo 'boom'): quebrou"])
  })

  it('reúne vários erros de uma vez, na ordem do schema', () => {
    setEnv('__M1', 'x'); setEnv('__M2', 'y')
    expect(errorsOf(() => defineConfig({
      a: config.number('__M1', 1),
      ok: config.string('__M_OK', 'fine'),
      b: config.boolean('__M2', true),
      c: config.string('__M_REQ', undefined, true),
    }))).toHaveLength(3)
  })
})

describe('extendConfig e defineNestedConfig', () => {
  it('extendConfig sobrescreve default e acrescenta campos (tipos seguem o novo)', () => {
    const base = { name: config.string('__X_NAME', 'base'), port: config.number('__X_PORT', 1) }
    const c = defineConfig(extendConfig(base, { name: config.string('__X_NAME', 'app'), debug: config.boolean('__X_DEBUG', true) }))
    expect(c).toEqual({ name: 'app', port: 1, debug: true })
    expectTypeOf(c.debug).toEqualTypeOf<boolean>()
    expectTypeOf(c.port).toEqualTypeOf<number>()
  })

  it('defineNestedConfig tipa cada grupo', () => {
    const c = defineNestedConfig({
      server: { port: config.number('__NG_PORT', 3000) },
      cors: { origins: config.array('__NG_ORIG', ['*']), maxAge: config.number('__NG_AGE') },
    })
    expectTypeOf(c.server.port).toEqualTypeOf<number>()
    expectTypeOf(c.cors.maxAge).toEqualTypeOf<number | undefined>()
    expect(c).toEqual({ server: { port: 3000 }, cors: { origins: ['*'] } })
  })
})

describe('validateConfig', () => {
  it('valida valores prontos sem ler o ambiente', () => {
    const schema = { level: config.enum('__VC_LEVEL', ['a', 'b'] as const, 'a'), n: config.number('__VC_N', undefined, true) }
    expect(validateConfig(schema, { level: 'b', n: 1 }).valid).toBe(true)
    const r = validateConfig(schema, {})
    expect(r.valid).toBe(false)
    expect(r.errors.map(e => e.field)).toEqual(['n'])
  })
})

describe('defineReactiveConfig', () => {
  it('reload relê o ambiente e avisa quem observa; unwatch para de avisar', () => {
    setEnv('__R_LEVEL', 'info')
    const live = defineReactiveConfig({ level: config.string('__R_LEVEL', 'debug') })
    const seen: string[] = []
    const stop = live.watch(c => seen.push(c.level))
    setEnv('__R_LEVEL', 'warn')
    live.reload()
    stop()
    setEnv('__R_LEVEL', 'error')
    live.reload()
    expect(seen).toEqual(['warn'])
    expect(live.get('level')).toBe('error')
    expect(live.has('level')).toBe(true)
  })

  it('reload inválido mantém a config anterior e lança', () => {
    setEnv('__R_PORT', '80')
    const live = defineReactiveConfig({ port: config.number('__R_PORT', 1) })
    setEnv('__R_PORT', 'oitenta')
    expect(() => live.reload()).toThrow(ConfigValidationError)
    expect(live.values.port).toBe(80)
  })
})

describe('env (API direta)', () => {
  it('get: tipo segue o default; sem default devolve string | undefined', () => {
    setEnv('__E_STR', 'v'); setEnv('__E_OBJ', '{"k":true}'); setEnv('__E_LIST', 'a,b')
    expectTypeOf(env.get('__E_STR')).toEqualTypeOf<string | undefined>()
    expectTypeOf(env.get('__E_STR', 1)).toEqualTypeOf<number>()
    expect(env.get('__E_STR')).toBe('v')
    expect(env.get('__E_NONE')).toBeUndefined()
    expect(env.get('__E_OBJ', {})).toEqual({ k: true })
    expect(env.get('__E_STR', {})).toEqual({})           // JSON inválido → default
    expect(env.get('__E_LIST', ['x'])).toEqual(['a', 'b'])
  })

  it('require e validate', () => {
    setEnv('__E_REQ', 'x'); setEnv('__E_MODE', 'b')
    expect(() => env.require(['__E_REQ'])).not.toThrow()
    expect(() => env.require(['__E_REQ', '__E_FALTA'])).toThrow(/__E_FALTA/)
    expect(() => env.validate('__E_MODE', ['a', 'b'])).not.toThrow()
    expect(() => env.validate('__E_MODE', ['a'])).toThrow(/__E_MODE precisa ser um destes valores: a; valor recebido: "b"/)
    expect(() => env.validate('__E_NONE', ['a'])).not.toThrow()
  })

  it('createNamespace: prefixo em get/has e all sem o prefixo', () => {
    setEnv('__DB_URL', 'postgres://x'); setEnv('__DB_POOL', '5'); setEnv('__OTHER', '1')
    const db = createNamespace('__DB_')
    expect(db.get('URL')).toBe('postgres://x')
    expect(db.get('POOL', 1)).toBe(5)
    expectTypeOf(db.get('POOL', 1)).toEqualTypeOf<number>()
    expect(db.has('URL')).toBe(true)
    expect(db.has('OTHER')).toBe(false)
    expect(db.all()).toEqual({ URL: 'postgres://x', POOL: '5' })
  })
})

describe('createConfigRepository (mais casos)', () => {
  const groups = () => ({
    app: { debug: false, retries: 0, name: 'a' },
    feature: { flags: { beta: false } },
  })

  it('has considera false e 0 como presentes', () => {
    const repo = createConfigRepository(groups())
    expect(repo.has('app.debug')).toBe(true)
    expect(repo.has('app.retries')).toBe(true)
  })

  it('get de um grupo inteiro e all refletem o set', () => {
    const repo = createConfigRepository(groups())
    repo.set('feature.flags.beta', true)
    expect(repo.get('feature.flags')).toEqual({ beta: true })
    expect(repo.all().feature.flags.beta).toBe(true)
  })

  it('set com valor do tipo errado não compila', () => {
    const repo = createConfigRepository(groups())
    // @ts-expect-error debug é boolean
    repo.set('app.debug', 'sim')
    // @ts-expect-error caminho inexistente
    repo.set('app.nada', 1)
    expect(true).toBe(true)
  })

  it('vários set e reset: original nunca muda', () => {
    const original = groups()
    const repo = createConfigRepository(original)
    repo.set('app.name', 'b')
    repo.set('app.retries', 3)
    const snapshot = repo.all()
    repo.set('app.name', 'c')
    expect(snapshot.app.name).toBe('b')          // cópia no caminho: snapshots antigos ficam intactos
    repo.reset()
    expect(repo.all()).toBe(original)
    expect(original.app).toEqual({ debug: false, retries: 0, name: 'a' })
  })

  it('funciona com grupos reais carregados por defineNestedConfig', () => {
    const server = defineNestedConfig({ http: { port: config.number('__RP_PORT', 8080) } })
    const repo = createConfigRepository({ server })
    expect(repo.get('server.http.port')).toBe(8080)
    expectTypeOf(repo.get('server.http.port')).toEqualTypeOf<number>()
  })
})
