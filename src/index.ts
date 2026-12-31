/**
 * @fluxstack/config
 *
 * Standalone, zero-dependency, declarative configuration system.
 * Laravel-inspired with full TypeScript type inference.
 *
 * @example
 * ```ts
 * import { defineConfig, config } from '@fluxstack/config'
 *
 * export const appConfig = defineConfig({
 *   name: config.string('APP_NAME', 'MyApp', true),
 *   port: config.number('PORT', 3000),
 *   debug: config.boolean('DEBUG', false),
 *   env: config.enum('NODE_ENV', ['development', 'production', 'test'] as const, 'development'),
 *   origins: config.array('CORS_ORIGINS', ['*']),
 * })
 * ```
 */

// Config schema system
export {
  defineConfig,
  defineReactiveConfig,
  defineNestedConfig,
  extendConfig,
  validateConfig,
  ReactiveConfig,
  config,
  envString,
  envNumber,
  envBoolean,
  envArray,
  envObject,
  envEnum,
} from './config-schema'

export type {
  ConfigFieldType,
  ConfigField,
  ConfigSchema,
  InferConfig,
  ValuedField,
} from './config-schema'

// Erros: o texto é para pessoas, o `code` é para programas
export { ConfigValidationError } from './errors'
export type { ConfigErrorCode, ValidationError, ValidationResult } from './errors'

// Repositório central (o `config('app.name')` do Laravel)
export { createConfigRepository } from './repository'
export type { ConfigRepository, ConfigPath, ConfigPathValue } from './repository'

// Environment variable loader
export { env, createNamespace, loadEnvFile, parseEnvFile } from './env'
export type { LoadEnvFileOptions } from './env'
