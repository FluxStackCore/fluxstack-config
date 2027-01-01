# Changelog

## 1.2.0 — 2027-01-01

As mensagens de erro passaram para o português e cada erro ganhou um código estável.

### Adicionado
- `ConfigValidationError.code` é sempre `'CONFIG_INVALID'`. Vale também entre cópias do pacote, onde `instanceof` falha.
- Cada problema de `errors` leva `code` (`REQUIRED`, `INVALID_TYPE`, `NOT_ALLOWED`, `VALIDATION_FAILED` ou
  `TRANSFORM_FAILED`) e, quando o campo tem variável, `env` com o nome dela. O tipo é `ConfigErrorCode`.
  `validateConfig` devolve os mesmos códigos.

### Mudado
- **Mensagens em português, dizendo a variável e o que se espera dela:**
  `PORT precisa ser um número (campo 'server.port'); valor recebido: "abc"` e
  `Falta a variável de ambiente APP_KEY (campo 'key')`, no lugar de `Field 'port' (from PORT): expected a number
  (got: "abc")` e `Field 'key' is required: set APP_KEY`. O cabeçalho é `Configuração inválida:`. Quem comparava o
  texto deve comparar `code`.
- Quando o valor não veio do ambiente (padrão do schema, valor passado a `validateConfig`), a mensagem fala do campo
  e não cita a variável: `O campo 'mode' precisa ser um destes valores: a, b`. Campo obrigatório sem valor é outro
  caso: ao carregar, a mensagem diz a variável a definir, mesmo com padrão vazio no schema; em `validateConfig`, que
  não lê o ambiente, é `O campo 'name' é obrigatório e está sem valor`. O `env` do problema traz a variável nos dois.
- Segredo sai como `[oculto]`, no lugar de `[redacted]`, no texto e em `value`.
- Variável com nome em português também é segredo: `SENHA`, `CHAVE`, `SEGREDO`, `CREDENCIAL` e `PRIVADO` em qualquer parte
  do nome, e `senha=`, `chave=` e `segredo=` numa URL. Antes, `PAGAMENTO_SENHA` aparecia inteira na mensagem. Para outro
  nome, `sensitive: true` no campo.
- `env.require` e `env.validate` lançam `ConfigValidationError`, com um problema por variável, e não mais um `Error`
  comum com texto próprio.
- Tipos: quem monta um `ValidationError` à mão precisa informar `code`.

## 1.1.0 — 2026-12-27

Revisão para voltar à ideia original (o `config/` do Laravel) e corrigir bugs.

### Corrigido
- **Tipagem:** campos com default ou obrigatórios saíam como `T | undefined`
  (`config.number('PORT', 3000)` virava `number | undefined`). Agora são `T`;
  só campos opcionais sem default incluem `undefined`.
- **Valor inválido no ambiente era engolido:** `PORT=abc` virava `undefined`
  (e o default se perdia), `DEBUG=tru` virava `true`, JSON inválido virava `{}`.
  Agora é erro no boot, com o nome da variável.
- **`env.get` devolvia o default de outra chamada:** o cache guardava o default
  por chave+tipo (`env.get('A', 1)` e depois `env.get('A', 2)` → `1`). Cache removido.
- **`defineNestedConfig` só mostrava os erros do primeiro grupo com problema.**
  Agora reúne todos, com caminho qualificado (`server.port`).
- **Segredos vazavam em mensagens de erro** (`(got: "valor")`). Campos sensíveis
  saem como `[redacted]`. Nos demais, some a credencial embutida em URL
  (`DATABASE_URL=postgres://[redacted]@host/db`, `?password=[redacted]`), e o erro
  de `transform` de um campo sensível não repete a mensagem original.
- **Default de array ou objeto era compartilhado por referência:** alterar a lista de
  uma config mudava o schema e todas as outras configs feitas com ele. Agora é copiado.

### Adicionado
- Inferência sem `as const`: `values: ['a', 'b']` em campos literais e `config.enum(..., ['a', 'b'])`
  já saem como `'a' | 'b'` (parâmetros de tipo `const`); `default: 3000` continua `number`.
- `createConfigRepository({...})`: acesso central por dot notation tipada
  (`config.get('server.port')`), `has`, `set`/`reset` para testes — o `config()` do Laravel.
- `ConfigValidationError` com a lista `errors`.
- `config.object()` / `envObject()` (o tipo `object` existia sem helper).
- `sensitive: true` em campos.
- `loadEnvFile()` / `parseEnvFile()` para runtimes que não carregam `.env` sozinhos (Node),
  com aspas seguidas de comentário e valores em várias linhas (chaves PEM).
- README.

### Interno
- Sem `any` e sem casts no código e nos testes, exceto uma única fronteira documentada
  (`asValidated`, onde o objeto já validado recebe o tipo inferido do schema).
- Regras de conversão numa fonte só (`parse.ts`), usada pelo schema e pelo `env.get`.
- Helpers gerados por uma fábrica (`FieldHelper<T>`) em vez de cinco blocos de sobrecargas repetidos.
- Repositório com cópia no caminho: `set` não clona a config inteira e nunca muta o original.
- **Desempenho:** `defineConfig` com 200 campos caiu de ~23 ms para ~0,06 ms (a versão
  anterior reconstruía o objeto inteiro do ambiente a cada campo).
- 101 testes; o type-check inclui os testes (`tsconfig.test.json`),
  então as asserções `expectTypeOf` e `@ts-expect-error` valem de verdade.

### Mudado
- Config inválida agora derruba o boot em casos que antes passavam em silêncio.
- `env.get` com booleano fora do padrão devolve o default (antes `false`).
- `env.clearCache()` virou no-op (não há mais cache); mantido por compatibilidade.
