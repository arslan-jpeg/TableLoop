// The reminder worker on its own, for a real server. `npm run demo` already includes it.
import { startWorker } from '../src/server/worker';
import { closeDb } from '../src/server/db';

const stop = startWorker(15);
console.log('TableLoop reminders are running. Stop with Ctrl+C');
const end = async () => { await stop(); await closeDb(); process.exit(0); };
process.on('SIGINT', () => void end()); process.on('SIGTERM', () => void end());
