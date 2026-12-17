import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) throw new Error('missing log file');
const text = readFileSync(file, 'utf8').slice(-12000).replace(/%/gu, '%25').replace(/\r/gu, '').replace(/\n/gu, '%0A');
console.log(`::error::${text}`);
