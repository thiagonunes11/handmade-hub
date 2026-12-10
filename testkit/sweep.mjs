// Remove bancos e buckets descartáveis que sobraram. Uso: node testkit/sweep.mjs [prefixo]   (padrão: hhtest_)
// Cuidado: sem prefixo, também remove os de uma suíte que esteja rodando agora.
import { sweep } from './local.mjs';

const result = await sweep(process.argv[2]);
console.log(JSON.stringify(result));
process.exitCode = result.left.length || result.leftBuckets.length || result.errors.length ? 1 : 0;
