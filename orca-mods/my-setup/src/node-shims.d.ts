// Just the Node APIs the worker uses, so `tsc` type-checks without installing @types/node
// (the plugin has no package.json or node_modules). Orca runs the worker on real Node.
declare module 'node:fs' {
  export type Dirent = { name: string; isDirectory(): boolean }
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string | Uint8Array): void
  export function utimesSync(path: string, atime: number, mtime: number): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
  export function mkdtempSync(prefix: string): string
  export function existsSync(path: string): boolean
  export function chmodSync(path: string, mode: number): void
}
declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
  export function platform(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
declare module 'node:child_process' {
  export type ExecFileError = Error & { code?: number | string; killed?: boolean; signal?: string | null }
  export function execFileSync(file: string, args: string[]): unknown
  export function execFile(
    file: string,
    args: string[],
    options: { timeout?: number; maxBuffer?: number; env?: Record<string, string | undefined>; encoding?: 'utf8' },
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown
}
declare const process: { env: Record<string, string | undefined>; platform: string }
