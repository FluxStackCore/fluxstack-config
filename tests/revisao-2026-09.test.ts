// Revisão de 2026-09-26: bugs corrigidos e o repositório estilo Laravel.
import { describe, it, expect, expectTypeOf, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  defineConfig,
  defineNestedConfig,
  config,
  env,
  createConfigRepository,
  ConfigValidationError,
  loadEnvFile,
  parseEnvFile,
} from '../src/index'

const touched = new Set<string>()
function setEnv(key: string, value: string) { touched.add(key); process.env[key] = value }
afterEach(() => { for (const k of touched) delete process.env[k]; touched.clear() })

describe('inferência de tipos', () => {
  it('campo com default ou obrigatório nunca é undefined; opcional sem default é', () => {
    setEnv('__T_REQ', 'x')
    const c = defineConfig({
      port: config.number('__T_PORT', 3000),
      name: config.string('__T_NAME', 'app'),
      debug: config.boolean('__T_DEBUG', false),
      env: config.enum('__T_ENV', ['dev', 'prod'] as const, 'dev'),
      tags: config.array('__T_TAGS', ['a']),
      req: config.string('__T_REQ', undefined, true),
      opt: config.string('__T_OPT'),
      obj: config.object<{ a: number }>('__T_OBJ', { a: 1 }),
    })
    expectTypeOf(c.port).toEqualTypeOf<number>()
    expectTypeOf(c.name).toEqualTypeOf<string>()
    expectTypeOf(c.debug).toEqualTypeOf<boolean>()
    expectTypeOf(c.env).toEqualTypeOf<'dev' | 'prod'>()
    expectTypeOf(c.tags).toEqualTypeOf<string[]>()
    expectTypeOf(c.req).toEqualTypeOf<string>()
    expectTypeOf(c.opt).toEqualTypeOf<string | undefined>()
    expectTypeOf(c.obj).toEqualTypeOf<{ a: number }>()
    expect(c.port).toBe(3000)
  })
})

describe('valor inválido no ambiente é erro, não undefined', () => {
  it('número inválido: antes virava undefined e o default se perdia', () => {
    setEnv('__BAD_PORT', 'abc')
    expect(() => defineConfig({ port: config.number('__BAD_PORT', 3000) }))
      .toThrow(/__BAD_PORT precisa ser um número \(campo 'port'\)/)
  })

  it('booleano fora do padrão: antes qualquer texto virava true', () => {
    setEnv('__BAD_BOOL', 'tru')
    expect(() => defineConfig({ debug: config.boolean('__BAD_BOOL', false) })).toThrow(/__BAD_BOOL precisa ser um booleano: true\/false/)
  })

  it('objeto com JSON inválido: antes virava {} em silêncio', () => {
    setEnv('__BAD_OBJ', '{nope')
    expect(() => defineConfig({ o: config.object('__BAD_OBJ', {}) })).toThrow(/__BAD_OBJ precisa ser um objeto JSON/)
  })

  it('valores válidos continuam funcionando', () => {
    setEnv('__OK_PORT', ' 8080 ')
    setEnv('__OK_BOOL', 'OFF')
    setEnv('__OK_OBJ', '{"a":2}')
    const c = defineConfig({
      port: config.number('__OK_PORT', 1),
      flag: config.boolean('__OK_BOOL', true),
      obj: config.object('__OK_OBJ', {}),
    })
    expect(c).toEqual({ port: 8080, flag: false, obj: { a: 2 } })
  })

  it('ConfigValidationError carrega a lista de erros', () => {
    setEnv('__BAD_A', 'x')
    setEnv('__BAD_B', 'y')
    try {
      defineConfig({ a: config.number('__BAD_A', 1), b: config.boolean('__BAD_B', true) })
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigValidationError)
      expect((err as ConfigValidationError).errors.map(e => e.field)).toEqual(['a', 'b'])
    }
  })
})

describe('segredos não aparecem em mensagens de erro', () => {
  it('mascara pelo nome da variável (SECRET/TOKEN/KEY/PASSWORD...)', () => {
    setEnv('__APP_SECRET', 'super-secreto-123')
    let message = ''
    try {
      defineConfig({ secret: { ...config.string('__APP_SECRET', ''), validate: (v: string) => v.length > 40 } })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toContain('[oculto]')
    expect(message).not.toContain('super-secreto-123')
  })

  it('mascara com sensitive: true mesmo com nome neutro', () => {
    setEnv('__NEUTRAL', 'abc')
    let message = ''
    try {
      defineConfig({ n: { ...config.number('__NEUTRAL', 1), sensitive: true } })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toContain('[oculto]')
    expect(message).not.toContain('"abc"')
  })
})

describe('defineNestedConfig reúne erros de todos os grupos', () => {
  it('mostra os erros dos dois grupos, com caminho qualificado', () => {
    setEnv('__NEST_A', 'x')
    setEnv('__NEST_B', 'y')
    try {
      defineNestedConfig({
        server: { port: config.number('__NEST_A', 1) },
        cache: { enabled: config.boolean('__NEST_B', true) },
      })
      expect.unreachable()
    } catch (err) {
      expect((err as ConfigValidationError).errors.map(e => e.field)).toEqual(['server.port', 'cache.enabled'])
    }
  })
})

describe('env', () => {
  it('não devolve o default de uma chamada anterior (bug do cache)', () => {
    expect(env.get('__NO_SUCH_VAR', 1)).toBe(1)
    expect(env.get('__NO_SUCH_VAR', 2)).toBe(2)
  })

  it('reflete mudanças no ambiente sem clearCache', () => {
    setEnv('__LIVE', '1')
    expect(env.get('__LIVE', 0)).toBe(1)
    setEnv('__LIVE', '2')
    expect(env.get('__LIVE', 0)).toBe(2)
  })

  it('booleano inválido cai no default em vez de virar false', () => {
    setEnv('__ENV_BOOL', 'talvez')
    expect(env.get('__ENV_BOOL', true)).toBe(true)
  })
})

describe('.env', () => {
  it('parseEnvFile: comentários, export, aspas e comentário no fim da linha', () => {
    const parsed = parseEnvFile([
      '# comentário',
      'A=1',
      'export B=dois',
      'C="com espaço # não é comentário"',
      "D='simples'",
      'E=valor # nota',
      'F="linha1\\nlinha2"',
      'invalido',
      '=semchave',
    ].join('\n'))
    expect(parsed).toEqual({
      A: '1', B: 'dois', C: 'com espaço # não é comentário', D: 'simples', E: 'valor', F: 'linha1\nlinha2',
    })
  })

  it('loadEnvFile aplica sem sobrescrever o ambiente real (a menos de override)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'flux-config-'))
    const file = join(dir, '.env')
    writeFileSync(file, '__FILE_ONLY=a\n__BOTH=do-arquivo\n')
    setEnv('__BOTH', 'do-sistema')
    touched.add('__FILE_ONLY')
    try {
      const applied = await loadEnvFile({ path: file })
      expect(applied).toEqual(['__FILE_ONLY'])
      expect(process.env.__FILE_ONLY).toBe('a')
      expect(process.env.__BOTH).toBe('do-sistema')
      await loadEnvFile({ path: file, override: true })
      expect(process.env.__BOTH).toBe('do-arquivo')
      expect(await loadEnvFile({ path: join(dir, 'nao-existe') })).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('createConfigRepository (config() do Laravel)', () => {
  const build = () => createConfigRepository({
    app: { name: 'FluxStack', debug: false, url: undefined as string | undefined },
    server: { port: 3000, cors: { origins: ['http://a'], credentials: false } },
  })

  it('get com dot notation e tipos inferidos', () => {
    const repo = build()
    expect(repo.get('app.name')).toBe('FluxStack')
    expect(repo.get('server.cors.origins')).toEqual(['http://a'])
    expectTypeOf(repo.get('server.port')).toEqualTypeOf<number>()
    expectTypeOf(repo.get('server.cors.origins')).toEqualTypeOf<string[]>()
    expectTypeOf(repo.get('app.url')).toEqualTypeOf<string | undefined>()
    // @ts-expect-error caminho inexistente não compila
    repo.get('server.nope')
  })

  it('fallback só quando o valor é undefined', () => {
    const repo = build()
    expect(repo.get('app.url', 'http://fallback')).toBe('http://fallback')
    expectTypeOf(repo.get('app.url', 'x')).toEqualTypeOf<string>()
    expect(repo.get('app.debug')).toBe(false)
  })

  it('has, set e reset', () => {
    const repo = build()
    expect(repo.has('app.url')).toBe(false)
    repo.set('app.url', 'http://x')
    repo.set('server.cors.credentials', true)
    expect(repo.get('app.url')).toBe('http://x')
    expect(repo.get('server.cors.credentials')).toBe(true)
    repo.reset()
    expect(repo.has('app.url')).toBe(false)
    expect(repo.get('server.cors.credentials')).toBe(false)
  })

  it('set não altera os objetos originais passados', () => {
    const app = { name: 'orig' }
    const repo = createConfigRepository({ app })
    repo.set('app.name', 'novo')
    expect(app.name).toBe('orig')
  })
})
