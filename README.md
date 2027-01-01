# @fluxstack/config

**Se a configuração está errada, o app não sobe, e diz por quê.**

Configuração declarativa e tipada para TypeScript, no espírito da pasta `config/` do Laravel. Você declara cada valor uma vez, com tipo e padrão. O pacote lê o ambiente, converte, valida e devolve um objeto tipado. Zero dependências; funciona no Bun e no Node.js.

```
Configuração inválida:
  - PORT precisa ser um número (campo 'port'); valor recebido: "abc"
  - Falta a variável de ambiente APP_KEY (campo 'key')
  - NODE_ENV precisa ser um destes valores: development, production, test (campo 'env'); valor recebido: "prod"

O que fazer: confira as variáveis de ambiente ou o arquivo .env.
```

Todos os problemas de uma vez, no boot, em vez de um `undefined` às três da manhã.

## Instalação

```bash
bun add @fluxstack/config
```

## 1. Declare cada grupo em um arquivo

```ts
// config/app.config.ts
import { config, defineConfig } from '@fluxstack/config'

export const appConfig = defineConfig({
  name: config.string('APP_NAME', 'MyApp'),
  env: config.enum('NODE_ENV', ['development', 'production', 'test'], 'development'),
  debug: config.boolean('APP_DEBUG', false),
  port: config.number('PORT', 3000),
  origins: config.array('CORS_ORIGINS', ['http://localhost:3000']),
  key: config.string('APP_KEY', undefined, true), // obrigatório
  sentryDsn: config.string('SENTRY_DSN'), // opcional
})

appConfig.port // number
appConfig.key // string
appConfig.sentryDsn // string | undefined
```

Os helpers são `config.string`, `number`, `boolean`, `array` (lista separada por vírgula), `object` (JSON) e `enum`. A assinatura é `(VARIÁVEL, padrão?, obrigatório?)`; o `enum` recebe a lista de valores antes do padrão.

Grupos aninhados carregam juntos, e um campo pode ter regra própria:

```ts
// config/server.config.ts
import { config, defineNestedConfig } from '@fluxstack/config'

export const serverConfig = defineNestedConfig({
  server: {
    host: config.string('HOST', '0.0.0.0'),
    port: {
      ...config.number('PORT', 3000),
      validate: (v: number) => (v >= 1 && v <= 65535) || 'PORT deve estar entre 1 e 65535',
    },
  },
  cors: { credentials: config.boolean('CORS_CREDENTIALS', false) },
})
```

## 2. Junte tudo em um ponto de acesso

```ts
// config/index.ts
import { createConfigRepository } from '@fluxstack/config'
import { appConfig } from './app.config'
import { serverConfig } from './server.config'

export const config = createConfigRepository({ app: appConfig, server: serverConfig })

config.get('app.name') // string
config.get('server.cors.credentials') // boolean
config.get('app.sentryDsn', 'off') // valor alternativo quando não definido
config.has('app.sentryDsn') // boolean
```

O caminho é conferido pelo compilador: `config.get('server.nope')` não compila.

Nos testes, `config.set('app.debug', true)` troca um valor e `config.reset()` desfaz.

## Regras de leitura

- Valor que não converte para o tipo do campo é **erro**, nunca `undefined`.
- Booleanos aceitam `true/false`, `1/0`, `yes/no` e `on/off`.
- Variável vazia conta como não definida.
- **Segredos não aparecem nas mensagens.** Campos com `SECRET`, `TOKEN`, `KEY`, `PASSWORD`, `PASS`, `PRIVATE` ou `CREDENTIAL` no nome, os mesmos em português (`SENHA`, `CHAVE`, `SEGREDO`, `CREDENCIAL`, `PRIVADO`) ou marcados com `sensitive: true`, saem como `[oculto]`. Nos demais, só a credencial embutida em uma URL é escondida: `postgres://user:senha@db/app` vira `postgres://[oculto]@db/app`.

## Tratar o erro

O erro é um `ConfigValidationError`. O texto é para pessoas e pode mudar de uma versão para outra: um programa decide pelos códigos, que não mudam.

```ts
import { ConfigValidationError } from '@fluxstack/config'

try {
  await import('./config')
} catch (error) {
  if (error instanceof ConfigValidationError) {
    error.code // 'CONFIG_INVALID'
    for (const problem of error.errors) {
      problem.code // 'REQUIRED', 'INVALID_TYPE'...
      problem.field // 'server.port'
      problem.env // 'PORT', quando o campo tem variável
      problem.message // "PORT precisa ser um número (campo 'server.port')"
      problem.value // 'abc': o valor recebido, já sem segredos
    }
  }
}
```

| `code` do problema | Quando |
|---|---|
| `REQUIRED` | campo obrigatório sem valor |
| `INVALID_TYPE` | o valor não é do tipo do campo (número, booleano, objeto JSON) |
| `NOT_ALLOWED` | fora da lista de valores (`enum`, `env.validate`) |
| `VALIDATION_FAILED` | recusado pelo `validate` do campo |
| `TRANSFORM_FAILED` | o `transform` do campo lançou |

Se houver mais de uma cópia do pacote instalada (a do app e a de um plugin), `instanceof` falha entre elas; `error.code === 'CONFIG_INVALID'` vale para todas. `env.require` e `env.validate` lançam o mesmo erro.

`validateConfig(schema, valores)` devolve a mesma lista sem lançar. Como confere os valores que você passou, e não o ambiente, as mensagens falam do campo (`O campo 'name' é obrigatório e está sem valor`); a variável do campo continua em `env`.

## Recarregar sem reiniciar

```ts
import { config, defineReactiveConfig } from '@fluxstack/config'

const logs = defineReactiveConfig({ level: config.enum('LOG_LEVEL', ['debug', 'info'], 'info') })

logs.watch((c) => console.log('novo nível:', c.level))
logs.reload() // relê o ambiente; se ficar inválido, mantém o anterior e lança o erro
```

## Ler o ambiente direto

Para scripts e código de infraestrutura. No app, prefira a config declarada.

```ts
import { createNamespace, env, loadEnvFile } from '@fluxstack/config'

await loadEnvFile() // no Node.js: carrega o .env sem sobrescrever o ambiente real

env.get('PORT', 3000) // number; se o valor for inválido, 3000
env.has('DATABASE_URL')
env.require(['APP_KEY']) // lança se faltar

const db = createNamespace('DATABASE_')
db.get('URL') // DATABASE_URL
```

O Bun já carrega o `.env` sozinho. `loadEnvFile` aceita `export`, comentários e aspas, e dentro das aspas o valor pode ocupar várias linhas, como uma chave PEM. Ele não expande variáveis (`${OUTRA}`).

## Se você vem do Laravel

| Laravel | @fluxstack/config |
|---|---|
| `config/app.php` retorna um array | `config/app.config.ts` exporta `defineConfig({...})` |
| `env('APP_NAME', 'Laravel')` só dentro de `config/` | `config.string('APP_NAME', 'Laravel')` só dentro dos arquivos de config |
| `config('app.name')` em qualquer lugar | `config.get('app.name')`, **tipado** |
| `config(['app.debug' => true])` em testes | `config.set('app.debug', true)` e `config.reset()` |
| `.env` carregado pelo dotenv | O Bun carrega sozinho; no Node.js, `loadEnvFile()` |

É a configuração do [FluxStack](https://github.com/FluxStackCore/FluxStack), mas não depende dele.

## Licença

MIT
