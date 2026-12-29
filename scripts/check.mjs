// Everything that must pass before a change is done. Independent steps run together; browser tests need the build.
import { spawn } from 'node:child_process';

const run = (name, command) => new Promise(done => {
  const t = Date.now(), p = spawn(command, { shell: true }); let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; });
  p.on('close', code => { console.log(`${code ? 'FAIL' : 'ok  '}  ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); if (code || name === 'browser') console.log(out); done(!code); });
});
const first = await Promise.all([run('typecheck', 'npm run -s typecheck'), run('unit and soak tests', 'npm run -s test'), run('build', 'npm run -s build'), run('pages build', 'npm run -s build:pages')]);
process.exit(first.every(Boolean) && await run('browser', 'npm run -s test:e2e') ? 0 : 1);
