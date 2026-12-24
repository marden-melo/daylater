// Runs in every Node.js process of `daylater check`, before the project's own code. It writes
// down what the command needs to know: which programs saw the date, which tests ran and who
// they talked to. Like the preload, it must never break the project.
{
  const fs = process.getBuiltinModule('node:fs')
  const net = process.getBuiltinModule('node:net')
  const path = process.getBuiltinModule('node:path')

  type Socket = import('node:net').Socket
  type Server = import('node:net').Server

  const folder = process.env.DAYLATER_CHECK!

  const attempt = (action: () => void) => {
    try {
      action()
    } catch {
      // Without this record the command says it could not test, which is true.
    }
  }

  /** The script of this process, with the links of node_modules/.bin resolved. */
  function mainScript(): string {
    const script = process.argv[1] ?? ''
    try {
      return fs.realpathSync(script)
    } catch {
      return script
    }
  }

  /** Adds our reporter to Vitest or Jest, next to the ones that the command line already has. */
  function addReporter(script: string): void {
    const runner = /[\\/]vitest[\\/](vitest|dist[\\/]cli)\.m?js$/.test(script)
      ? { name: 'vitest', option: '--reporter' }
      : /[\\/]jest(-cli)?[\\/]bin[\\/]jest\.js$/.test(script)
        ? { name: 'jest', option: '--reporters' }
        : undefined
    // A test can run another test runner. Its results are not results of this suite.
    if (!runner || process.env.DAYLATER_IN_RUNNER) return
    process.env.DAYLATER_IN_RUNNER = '1'
    const args = process.argv
    const isReporter = (arg: string) => arg === runner.option || arg.startsWith(`${runner.option}=`)
    const ours = [
      `${runner.option}=${path.join(__dirname, 'reporters', runner.name + (__filename.endsWith('.cts') ? '.ts' : '.js'))}`,
    ]
    if (!args.some(isReporter)) ours.unshift(`${runner.option}=default`)
    const end = args.indexOf('--')
    args.splice(end === -1 ? args.length : end, 0, ...ours)
  }

  function recordConnections(): void {
    // They look for updates of their own.
    if (
      /[\\/](npm|pnpm|yarn|corepack)[\\/](bin|lib|dist)[\\/]|[\\/]yarn[^\\/]*\.c?js$/.test(
        mainScript(),
      )
    )
      return
    const seen = new Set<string>()
    const record = (line: string) => {
      if (seen.has(line)) return
      seen.add(line)
      attempt(() => fs.appendFileSync(path.join(folder, 'network'), `${line}\n`))
    }
    const { connect } = net.Socket.prototype
    net.Socket.prototype.connect = function (this: Socket & { _host?: string }, ...args: never[]) {
      this.once('connect', () => {
        if (this.remotePort) record(`to ${this._host ?? this.remoteAddress} ${this.remotePort}`)
      })
      return Reflect.apply(connect, this, args) as Socket
    }
    const { listen } = net.Server.prototype
    net.Server.prototype.listen = function (this: Server, ...args: never[]) {
      this.once('listening', () => {
        const address = this.address()
        if (address && typeof address === 'object') record(`on ${address.port}`)
      })
      return Reflect.apply(listen, this, args) as Server
    }
  }

  /** A script of the project can start the tests with an environment that leaves us out. */
  function recordLostProcesses(): void {
    const childProcess = process.getBuiltinModule('node:child_process')
    const isNode = (program: string) =>
      /^(node|npm|npx|pnpm|yarn)(\.exe|\.cmd)?$/.test(path.basename(program))
    const lost = () => attempt(() => fs.writeFileSync(path.join(folder, `lost-${process.pid}`), ''))

    const { prototype } = childProcess.ChildProcess as unknown as {
      prototype: { spawn(options: { file: string; envPairs?: string[] }): unknown }
    }
    const { spawn } = prototype
    prototype.spawn = function (options) {
      const hasEvidence = options.envPairs?.some((pair) => pair.startsWith('DAYLATER_CHECK='))
      if (!hasEvidence && isNode(options.file)) lost()
      return spawn.call(this, options)
    }
    for (const name of ['spawnSync', 'execFileSync'] as const) {
      const original = childProcess[name] as (...args: unknown[]) => unknown
      const wrapped = (...args: unknown[]) => {
        const options = args.slice(1).find((arg) => !Array.isArray(arg)) as
          { env?: NodeJS.ProcessEnv } | undefined
        if (options?.env && !options.env.DAYLATER_CHECK && isNode(String(args[0]))) lost()
        return original(...args)
      }
      Object.assign(childProcess, { [name]: wrapped })
    }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }

  if (process.getBuiltinModule('node:worker_threads').isMainThread) {
    attempt(() => {
      const script = mainScript()
      fs.writeFileSync(path.join(folder, `process-${process.pid}.json`), JSON.stringify({ script }))
      addReporter(script)
      if (!/[\\/]node_modules[\\/]/.test(script) && !process.env.DAYLATER_IN_RUNNER)
        recordLostProcesses()
    })
  }
  attempt(recordConnections)
}
