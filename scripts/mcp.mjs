import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchCommand } from './store.mjs';

const [adapter, prefix, windowsPrefix, cmd, chrome] = process.argv.slice(2);
const { serve } = await import(pathToFileURL(join(adapter, 'adapters/mcp.mjs')));
await serve(launchCommand([prefix, windowsPrefix, cmd], chrome === '--chrome'), { cwd: prefix });
