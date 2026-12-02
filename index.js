import 'dotenv/config';
import { startServer } from './src/server.js';

startServer().catch((error) => {
  console.error('Failed to start AuToo API:', error);
  process.exitCode = 1;
});