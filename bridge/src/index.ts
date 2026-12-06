import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { BridgeServer } from './bridgeServer.js';

async function main(): Promise<void> {
  const logger = createLogger();
  const config = loadConfig();
  const bridge = new BridgeServer({ config, logger });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('signal_received', { signal });
    try {
      await bridge.stop();
      process.exit(0);
    } catch (err) {
      logger.error('shutdown_error', { error: err instanceof Error ? err.message : String(err) });
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled_rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });

  await bridge.start();
}

main().catch((err: unknown) => {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level: 'error',
    event: 'bridge_fatal',
    error: err instanceof Error ? err.message : String(err),
  });
  process.stderr.write(`${payload}\n`);
  process.exit(1);
});
