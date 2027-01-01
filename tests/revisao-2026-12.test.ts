// Revisão de 2026-12-27: `.env` com comentário depois das aspas e valor em
// várias linhas, senha de URL em mensagem de erro e default compartilhado.
import { describe, it, expect, afterEach } from 'vitest'
import { defineConfig, defineReactiveConfig, config, env, parseEnvFile } from '../src/index'

const touched = new Set<string>()
function setEnv(key: string, value: string) { touched.add(key); process.env[key] = value }
afterEach(() => { for (const k of touched) delete process.env[k]; touched.clear() })

function messageOf(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return expect.unreachable('deveria ter lançado')
}

describe('parseEnvFile', () => {
  it('aspas seguidas de comentário não ficam no valor', () => {
    expect(parseEnvFile([
      'A="valor" # nota',
      "B='valor' # it's",
      'C="com # dentro"\t# fora',
      'D="" # vazio',
      'E="grudado"#nota',
    ].join('\n'))).toEqual({ A: 'valor', B: 'valor', C: 'com # dentro', D: '', E: 'grudado' })
  })

  it.each(['\n', '\r\n'])('valor entre aspas pode ocupar várias linhas (fim de linha %j)', (eol) => {
    expect(parseEnvFile([
      'KEY="-----BEGIN KEY-----',
      'abc=',
      '# não é comentário',
      '-----END KEY-----" # nota',
      "S='um",
      "dois'",
      'DEPOIS=1',
    ].join(eol))).toEqual({
      KEY: '-----BEGIN KEY-----\nabc=\n# não é comentário\n-----END KEY-----',
      S: 'um\ndois',
      DEPOIS: '1',
    })
  })

  it('aspas sem fechamento não engolem as linhas seguintes', () => {
    expect(parseEnvFile('A="aberta\nB="ok"\nC=1')).toEqual({ A: '"aberta', B: 'ok', C: '1' })
    expect(parseEnvFile("A='aberta\nB=1")).toEqual({ A: "'aberta", B: '1' })
  })

  it('aspas no meio, escapes e barra no fim continuam como antes', () => {
    expect(parseEnvFile([
      'A="diz \\"oi\\""',
      'B="a"b"',
      'C="C:\\dir\\"',
      `D='{"x":"y"}'`,
      'E="',
    ].join('\n'))).toEqual({ A: 'diz "oi"', B: 'a"b', C: 'C:\\dir\\', D: '{"x":"y"}', E: '"' })
  })
})

describe('credenciais fora das mensagens de erro', () => {
  it.each([
    ['postgres://user:s3nh4@db:5432/app', 'postgres://[oculto]@db:5432/app'],
    ['redis://:s3nh4@cache:6379', 'redis://[oculto]@cache:6379'],
    ['postgres:/user:s3nh4@db', 'postgres:/[oculto]@db'],
    ['postgres://user:s3@nh/4@db/app', 'postgres://[oculto]@db/app'],
    ['postgres://db/app?user=u&password=s3nh4&ssl=1', 'postgres://db/app?user=u&password=[oculto]&ssl=1'],
    ['https://api/x?chave_api=s3nh4&segredo=s3nh4&senha=s3nh4&uf=sp', 'https://api/x?chave_api=[oculto]&segredo=[oculto]&senha=[oculto]&uf=sp'],
    ['http://sem-senha:8080/x', 'http://sem-senha:8080/x'],
  ])('%s', (url, shown) => {
    setEnv('__T_DATABASE_URL', url)
    const never = { validate: () => false }
    expect(messageOf(() => defineConfig({ url: { ...config.string('__T_DATABASE_URL'), ...never } }))).toContain(`; valor recebido: "${shown}"`)
    expect(messageOf(() => defineConfig({ url: { ...config.array('__T_DATABASE_URL'), ...never } }))).toContain(`; valor recebido: ["${shown}"]`)
    expect(messageOf(() => defineConfig({ url: config.number('__T_DATABASE_URL') }))).toContain(`; valor recebido: "${shown}"`)
    expect(messageOf(() => env.validate('__T_DATABASE_URL', ['x']))).toContain(`"${shown}"`)
  })

  it.each(['PAGAMENTO_SENHA', 'CHAVE_PIX', 'SEGREDO_DO_JWT', 'CREDENCIAIS_AWS', 'CERTIFICADO_PRIVADO'])(
    'nome em português: %s',
    (name) => {
      setEnv(`__T_${name}`, 's3nh4')
      const error = messageOf(() => defineConfig({ x: { ...config.string(`__T_${name}`), validate: () => false } }))
      expect(error).toContain('valor recebido: "[oculto]"')
      expect(error).not.toContain('s3nh4')
      expect(messageOf(() => env.validate(`__T_${name}`, ['x']))).not.toContain('s3nh4')
    },
  )

  it('objeto JSON: a chave em português também é escondida', () => {
    setEnv('__T_BANCO', '{"usuario":"ana","senha":"s3nh4"}')
    const error = messageOf(() => defineConfig({ banco: { ...config.object('__T_BANCO'), validate: () => false } }))
    expect(error).toContain('ana')
    expect(error).not.toContain('s3nh4')
  })

  it('erro de transform não repete o valor sensível', () => {
    setEnv('__T_API_TOKEN', 's3nh4')
    const message = messageOf(() => defineConfig({
      token: { ...config.string('__T_API_TOKEN'), transform: (v) => String(JSON.parse(String(v))) },
    }))
    expect(message).toContain("  - O transform de __T_API_TOKEN falhou (campo 'token')\n")
    expect(message).not.toContain('s3nh4')
    expect(messageOf(() => env.validate('__T_API_TOKEN', ['x']))).not.toContain('s3nh4')
  })
})

describe('defaults', () => {
  it('array e objeto são copiados: alterar uma config não muda o schema nem as outras', () => {
    const schema = {
      origins: config.array('__T_ORIGINS', ['http://a']),
      limits: config.object('__T_LIMITS', { upload: { mb: 5 } }),
    }
    const first = defineConfig(schema)
    first.origins.push('http://b')
    first.limits.upload.mb = 99
    expect(defineConfig(schema)).toEqual({ origins: ['http://a'], limits: { upload: { mb: 5 } } })

    const live = defineReactiveConfig(schema)
    live.values.origins.push('http://c')
    expect(live.reload().origins).toEqual(['http://a'])
  })

  it('instâncias de classe e funções no default seguem por referência', () => {
    const when = new Date(0)
    const onHit = () => 1
    const c = defineConfig({ opts: config.object('__T_OPTS', { when, onHit }) })
    expect(c.opts.when).toBe(when)
    expect(c.opts.onHit).toBe(onHit)
  })
})
