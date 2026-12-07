// Just the Node APIs the worker uses, so `tsc` type-checks without installing @types/node
// (the plugin has no package.json or node_modules). Orca runs the worker on real Node.
declare module 'node:fs' {
  export function readdirSync(path: string): string[]
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function mkdtempSync(prefix: string): string
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function existsSync(path: string): boolean
  export function lstatSync(path: string): { isSymbolicLink(): boolean }
  export function realpathSync(path: string): string
  export function symlinkSync(target: string, path: string): void
  export function openSync(path: string, flags: 'r' | number, mode?: number): number
  export const constants: { O_WRONLY: number; O_CREAT: number; O_TRUNC: number; O_NOFOLLOW: number }
  export function fstatSync(fd: number): { isFile(): boolean }
  export function writeSync(fd: number, data: string): number
  export function readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number
  export function closeSync(fd: number): void
  export function statSync(path: string): { mtimeMs: number; size: number; isFile(): boolean }
  export function chmodSync(path: string, mode: number): void
}
declare module 'node:crypto' {
  export function randomBytes(size: number): { toString(encoding: 'hex'): string }
}
declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function basename(path: string): string
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
declare module 'node:child_process' {
  type Stream = { on(event: 'data', listener: (chunk: { toString(): string }) => void): void }
  export type ChildProcess = {
    stdout: Stream
    stderr: Stream
    kill(signal?: string): boolean
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null, signal: string | null) => void): void
  }
  export function spawn(
    command: string,
    args: readonly string[],
    options: { cwd?: string; env?: Record<string, string | undefined>; stdio?: ['ignore', 'pipe', 'pipe'] }
  ): ChildProcess
}
declare const process: { env: Record<string, string | undefined>; platform: string }
