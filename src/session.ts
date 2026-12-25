import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** An app running under daylater. It is a file that every process of the app reads. */
export interface Session {
  /** The process id of the daylater command. */
  pid: number
  command: string
  cwd: string
  /** How far the app's date is from the real one, in ms. */
  offset: number
}

const uid = process.getuid?.()

/** Some systems share the temporary folder, so nobody else can be able to write in ours. */
function sessionsFolder(): string {
  const folder = join(tmpdir(), uid === undefined ? 'daylater' : `daylater-${uid}`)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const stats = lstatSync(folder)
  const isOurs = uid === undefined || (stats.uid === uid && (stats.mode & 0o077) === 0)
  if (!stats.isDirectory() || !isOurs) {
    throw new Error(`${folder} belongs to someone else or is open to other users`)
  }
  return folder
}

export function sessionFile(pid: number): string {
  return join(sessionsFolder(), `${pid}.json`)
}

export function writeSession(session: Session): string {
  const file = sessionFile(session.pid)
  // The app never sees a file that is half written.
  writeFileSync(`${file}.new`, JSON.stringify(session), { mode: 0o600 })
  renameSync(`${file}.new`, file)
  return file
}

export function removeSession(file: string): void {
  for (const path of [file, startedFile(file), escapesFolder(file)]) {
    rmSync(path, { recursive: true, force: true })
  }
}

/** The preload creates it when the first Node.js process starts. */
export const startedFile = (file: string) => `${file}.started`

/** Where the processes of the app write which ones started without the preload. */
export const escapesFolder = (file: string) => `${file}.escapes`

/** Makes that folder, without what an older command with the same id left there. */
export function makeEscapesFolder(file: string): void {
  rmSync(escapesFolder(file), { recursive: true, force: true })
  mkdirSync(escapesFolder(file), { mode: 0o700 })
}

/** The apps that are running now. Forgets the ones that ended without cleaning up. */
export function listSessions(): Session[] {
  const folder = sessionsFolder()
  const sessions: Session[] = []
  for (const name of readdirSync(folder)) {
    if (!/^\d+\.json$/.test(name)) continue
    const file = join(folder, name)
    if (!isRunning(Number.parseInt(name, 10))) {
      removeSession(file)
      continue
    }
    try {
      sessions.push(JSON.parse(readFileSync(file, 'utf8')) as Session)
    } catch {
      // It ended just now.
    }
  }
  return sessions
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
