import { parseConfig } from './config.js';
import { createWorkerServer } from './server.js';
import { SupabaseRest } from './supabase.js';
import { WhatsAppWorker } from './worker.js';

const config = parseConfig();
const db = config.supabaseUrl && config.supabaseServiceKey
  ? new SupabaseRest({ url: config.supabaseUrl, serviceKey: config.supabaseServiceKey })
  : null;

const worker = new WhatsAppWorker({ config, db });
const server = createWorkerServer({ worker, config });

server.listen(config.port, '0.0.0.0', () => {
  console.log(`[valora-whatsapp] worker ouvindo na porta ${config.port}`);
  // Sobe o HTTP primeiro (health check rápido) e restaura a sessão em seguida.
  void worker.boot().catch((error) => {
    console.warn(`[valora-whatsapp] boot: ${error?.message || 'erro desconhecido'}`);
  });
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[valora-whatsapp] ${signal}: encerrando`);
  const force = setTimeout(() => process.exit(0), 10_000);
  force.unref?.();
  server.close();
  await worker.shutdown().catch(() => undefined);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
