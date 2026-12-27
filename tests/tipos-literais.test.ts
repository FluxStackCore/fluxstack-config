// Tipos de campos escritos como objeto literal (sem helper) e helpers sem `as const`.
// Checado pelo `bun run typecheck` (tsconfig.test.json) — falha de tipo quebra a CI.
import { describe, it, expect, expectTypeOf } from 'vitest'
import { defineConfig, defineNestedConfig, config } from '../src/index'

describe('inferência sem as const', () => {
  it('objetos literais e helpers saem com o tipo exato', () => {
    process.env.__LIT_REQ = 'r'
    try {
      const c = defineConfig({
        req: { type: 'string', env: '__LIT_REQ', required: true },
        port: { type: 'number', env: '__LIT_PORT', default: 3000, validate: (v: number) => v > 0 },
        opt: { type: 'string', env: '__LIT_OPT' },
        lvl: { type: 'enum', env: '__LIT_LVL', values: ['a', 'b'], default: 'a' },
        tags: { type: 'array', env: '__LIT_TAGS', default: ['x'] },
        flag: { type: 'boolean', env: '__LIT_F', default: true },
        h1: config.number('__LIT_H1', 1),
        h2: config.enum('__LIT_H2', ['x', 'y'], 'x'),
        h3: config.object<{ a: number }>('__LIT_H3', { a: 1 }),
      })
      expectTypeOf(c.req).toEqualTypeOf<string>()
      expectTypeOf(c.port).toEqualTypeOf<number>()        // não o literal 3000
      expectTypeOf(c.opt).toEqualTypeOf<string | undefined>()
      expectTypeOf(c.lvl).toEqualTypeOf<'a' | 'b'>()      // sem `as const`
      expectTypeOf(c.tags).toEqualTypeOf<string[]>()
      expectTypeOf(c.flag).toEqualTypeOf<boolean>()
      expectTypeOf(c.h1).toEqualTypeOf<number>()
      expectTypeOf(c.h2).toEqualTypeOf<'x' | 'y'>()
      expectTypeOf(c.h3).toEqualTypeOf<{ a: number }>()
      expect(c).toMatchObject({ req: 'r', port: 3000, lvl: 'a', tags: ['x'], flag: true, h2: 'x' })
    } finally {
      delete process.env.__LIT_REQ
    }
  })

  it('grupos aninhados com literais', () => {
    process.env.__LIT_N = '7'
    try {
      const n = defineNestedConfig({
        s: {
          req: { type: 'number', env: '__LIT_N', required: true },
          e: { type: 'enum', env: '__LIT_E', values: ['p', 'q'], default: 'p' },
        },
      })
      expectTypeOf(n.s.req).toEqualTypeOf<number>()
      expectTypeOf(n.s.e).toEqualTypeOf<'p' | 'q'>()
      expect(n.s).toEqual({ req: 7, e: 'p' })
    } finally {
      delete process.env.__LIT_N
    }
  })
})
