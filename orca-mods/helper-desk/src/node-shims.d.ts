// Just the Node APIs the worker uses, so `tsc` type-checks without installing @types/node
// (the plugin has no package.json or node_modules). Orca runs the worker on real Node.
declare module 'node:fs' {
  export function readdirSync(path: string): string[]
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string): void
  export function appendFileSync(path: string, data: string): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function mkdtempSync(prefix: string): string
  export function utimesSync(path: string, atime: Date, mtime: Date): void
  export function existsSync(path: string): boolean
  export function openSync(path: string, flags: 'r'): number
  export function readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number
  export function closeSync(fd: number): void
  export function statSync(path: string): { mtimeMs: number; size: number }
  export type FSWatcher = { close(): void; on(event: 'error', listener: (error: Error) => void): void }
  export function watch(path: string, listener: (eventType: string, filename: string | null) => void): FSWatcher
}
declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function basename(path: string): string
}
declare const process: {
  env: Record<string, string | undefined>
  argv: string[]
  /** Node's built-in SQLite (Node 22.13+), loaded only when present; undefined when this Node has none. */
  getBuiltinModule?(id: 'node:sqlite'):
    | {
        DatabaseSync: new (
          path: string,
          options?: { readOnly?: boolean; timeout?: number }
        ) => {
          prepare(sql: string): { get(...params: (string | number | null)[]): unknown; all(...params: (string | number | null)[]): unknown[] }
          exec(sql: string): void
          close(): void
        }
      }
    | undefined
}
