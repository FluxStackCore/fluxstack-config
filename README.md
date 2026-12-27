# @fluxstack/config

Configuração declarativa e tipada para apps TypeScript, inspirada no `config/` do Laravel.
Zero dependências em runtime.

| Laravel | @fluxstack/config |
|---|---|
| `config/app.php` retorna um array | `config/app.config.ts` exporta `defineConfig({...})` |
| `env('APP_NAME', 'Laravel')` só dentro de `config/` | `config.string('APP_NAME', 'Laravel')` só dentro dos arquivos de config |
| `config('app.name')` em qualquer lugar | `config.get('app.name')` — **tipado** |
| `config(['app.debug' => true])` em testes | `config.set('app.debug', true)` / `config.reset()` |
| `.env` carregado pelo dotenv | Bun carrega sozinho; no Node use `loadEnvFile()` |
| Config inválida estoura no boot | `ConfigValidationError` com **todos** os problemas de uma vez |

## Instalação

```bash
bun add @fluxstack/config
```

## 1. Declare cada grupo num arquivo

```ts
// config/app.config.ts
import { defineConfig, config } from '@fluxstack/config'

export const appConfig = defineConfig({
  name: config.string('APP_NAME', 'MyApp'),
  env: config.enum('NODE_ENV', ['development', 'production', 'test'] as const, 'development'),
  debug: config.boolean('APP_DEBUG', false),
  port: config.number('PORT', 3000),
  origins: config.array('CORS_ORIGINS', ['http://localhost:3000']),
  key: config.string('APP_KEY', undefined, true),   // obrigatório
  sentryDsn: config.string('SENTRY_DSN'),            // opcional
})

appConfig.port      // number            (tem default)
appConfig.key       // string            (obrigatório)
appConfig.sentryDsn // string | undefined (opcional, sem default)
```

Helpers: `config.string`, `config.number`, `config.boolean`, `config.array` (lista separada
por vírgula), `config.object` (JSON), `config.enum`. Assinatura: `(ENV_VAR, default?, required?)`.

Grupos aninhados carregam juntos e reportam os erros de todos:

```ts
export const serverConfig = defineNestedConfig({
  server: { port: config.number('PORT', 3000), host: config.string('HOST', '0.0.0.0') },
  cors: { credentials: config.boolean('CORS_CREDENTIALS', false) },
})
```

Campo com regras próprias:

```ts
port: {
  ...config.number('PORT', 3000),
  validate: (v: number) => (v >= 1 && v <= 65535) || 'PORT deve estar entre 1 e 65535',
},
```

## 2. Um ponto de acesso central

```ts
// config/index.ts
import { createConfigRepository } from '@fluxstack/config'
import { appConfig } from './app.config'
import { serverConfig } from './server.config'

export const config = createConfigRepository({ app: appConfig, server: serverConfig })
```

```ts
import { config } from '@/config'

config.get('app.name')                // string
config.get('server.cors.credentials') // boolean
config.get('app.sentryDsn', 'off')    // fallback quando undefined
config.has('app.sentryDsn')           // boolean
config.get('server.nope')             // ✗ erro de compilação: caminho não existe
```

Em testes:

```ts
config.set('app.debug', true)
// ...
config.reset()
```

## Validação (fail fast)

Todo valor vindo do ambiente é convertido para o tipo do campo. Valor que não converte é
**erro no boot**, não `undefined`:

```
Configuration validation failed:
  - Field 'port' (from PORT): expected a number (got: "abc")
  - Field 'key' is required: set APP_KEY
  - Field 'env' must be one of: development, production, test (got: "prod")
```

Booleanos aceitam `true/false/1/0/yes/no/on/off`. Variável vazia conta como não definida.

**Segredos nunca aparecem em mensagens:** campos cujo nome contém `SECRET`, `TOKEN`, `KEY`,
`PASSWORD`, `PASS`, `PRIVATE` ou `CREDENTIAL` — ou marcados com `sensitive: true` — saem como
`[redacted]`. Nos demais campos, só a credencial embutida em URL é escondida:
`DATABASE_URL=postgres://user:senha@db/app` aparece como `postgres://[redacted]@db/app`.

## Recarregar em runtime

```ts
const live = defineReactiveConfig({ level: config.enum('LOG_LEVEL', ['debug', 'info'] as const, 'info') })
live.watch(c => logger.setLevel(c.level))
live.reload() // relê o ambiente; se ficar inválido, mantém o anterior e lança
```

## Variáveis de ambiente direto

Para scripts e código de infraestrutura. No app, prefira a config.

```ts
import { env, createNamespace, loadEnvFile } from '@fluxstack/config'

env.get('PORT', 3000)        // number (inválido → default)
env.has('DATABASE_URL')
env.require(['APP_KEY'])     // lança se faltar

const db = createNamespace('DATABASE_')
db.get('URL')                // DATABASE_URL

await loadEnvFile()          // Node: carrega .env sem sobrescrever o ambiente real
```

`loadEnvFile` aceita `export`, comentários e aspas; entre aspas o valor pode ocupar várias
linhas (chave PEM). Não expande variáveis (`${OUTRA}`).

## Licença

MIT
