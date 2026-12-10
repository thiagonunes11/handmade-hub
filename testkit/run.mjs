// Roda `node --test <args>` com um prefixo próprio e, em QUALQUER saída (sucesso, falha, SIGINT/SIGTERM), remove o que
// sobrou de bancos e buckets desse prefixo e confere que não restou nada. Uso: node testkit/run.mjs [args do node --test]
import { spawn } from 'node:child_process';
import { PREFIX, probeBucketNames, sweep } from './local.mjs';

const prefix = PREFIX + Date.now().toString(36) + process.pid.toString(36) + '_';
await probeBucketNames(prefix);
const child = spawn(process.execPath, ['--test', ...process.argv.slice(2)], {
  stdio: 'inherit', env: {...process.env, HHTEST_RUN: prefix.slice(0, -1)},
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
const code = await new Promise(resolve => child.on('exit', (status, signal) => resolve(status ?? (signal ? 1 : 0))));
const result = await sweep(prefix);
const leftovers = result.databases.length + result.buckets.length;
if (leftovers) console.error('Varredura final removeu sobras: ' + result.databases.length + ' banco(s), ' + result.buckets.length + ' bucket(s).');
if (result.left.length || result.leftBuckets.length || result.errors.length) {
  console.error('Sobras NÃO removidas: ' + JSON.stringify(result));
  process.exit(code || 1);
}
console.log('# limpeza: nenhum banco ou bucket ' + prefix + '* restante');
process.exit(code);
