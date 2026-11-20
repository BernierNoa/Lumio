import { resolve } from 'node:path';
import { checkArchitecture } from './check';

const root = resolve(import.meta.dirname, '../../..');
const violations = checkArchitecture(root);
for (const v of violations) console.error(`✗ ${v.file}: « ${v.specifier} » — ${v.rule}`);
if (violations.length) process.exit(1);
console.log('Architecture OK');
