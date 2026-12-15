// Writes docs/openapi.json from the real routes: npm run openapi
import fs from 'node:fs';
import { closeDb } from '../src/server/db';
import { openapi } from '../src/server/openapi';
fs.writeFileSync('docs/openapi.json', `${JSON.stringify(openapi(), null, 1)}\n`);
await closeDb();
console.log('docs/openapi.json written.');
