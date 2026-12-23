// Prints the year that every way of asking for the date gives, in every place code can run.
const { spawnSync, fork } = require('node:child_process')
const { Worker, isMainThread, parentPort } = require('node:worker_threads')
const vm = require('node:vm')

const ASK = `(() => {
  const format = { year: 'numeric', timeZone: 'UTC' }
  const formatter = new Intl.DateTimeFormat('en', format)
  const answers = {
    'new Date()': new Date().getUTCFullYear(),
    'Date.now()': new Date(Date.now()).getUTCFullYear(),
    'Date()': Number(Date().split(' ')[3]),
    'Reflect.construct': Reflect.construct(Date, []).getUTCFullYear(),
    subclass: new (class extends Date {})().getUTCFullYear(),
    constructor: new (new Date(0).constructor)().getUTCFullYear(),
    'Intl format': Number(formatter.format()),
    'Intl formatToParts': Number(formatter.formatToParts()[0].value),
  }
  if (typeof Temporal === 'object') {
    const { Now } = Temporal
    answers['Temporal.Now.instant'] = Now.instant().toZonedDateTimeISO('UTC').year
    answers['Temporal.Now.zonedDateTimeISO'] = Now.zonedDateTimeISO('UTC').year
    answers['Temporal.Now.plainDateTimeISO'] = Now.plainDateTimeISO('UTC').year
    answers['Temporal.Now.plainDateISO'] = Now.plainDateISO('UTC').year
  }
  return answers
})()`

const ask = () => vm.runInThisContext(ASK)

async function main() {
  const years = { main: ask(), 'vm context': vm.runInContext(ASK, vm.createContext({})) }
  const { createContext, runInContext } = await import('node:vm')
  years['vm context from ESM'] = runInContext(ASK, createContext({ Date }))
  for (const [name, options] of Object.entries({
    worker: {},
    'worker with its own execArgv': { execArgv: [] },
  })) {
    years[name] = await new Promise((resolve, reject) =>
      new Worker(__filename, options).on('message', resolve).on('error', reject),
    )
  }
  const { stdout } = spawnSync(process.execPath, [__filename, 'child'])
  years.child = JSON.parse(stdout)
  years.fork = await new Promise((resolve) =>
    fork(__filename, ['fork'], { execArgv: [] }).on('message', resolve),
  )
  console.log(JSON.stringify(years))
}

if (!isMainThread) parentPort.postMessage(ask())
else if (process.argv[2] === 'child') console.log(JSON.stringify(ask()))
else if (process.argv[2] === 'fork') process.send(ask(), () => process.disconnect())
else main()
