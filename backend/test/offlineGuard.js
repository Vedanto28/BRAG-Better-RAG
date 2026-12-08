// Test-only preload. Prevent dotenv and inherited configuration from enabling live services.
import dotenv from 'dotenv';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const deny = () => { throw new Error('OFFLINE_TEST: external operation blocked'); };
dotenv.config = () => ({ parsed: {} });
delete process.env.DATABASE_URL;
for (const key of Object.keys(process.env)) {
  if (/API_KEY|TOKEN|SECRET|PASSWORD|MCP|DATABASE_URL|GOOGLE_CLIENT|GITHUB_CLIENT/.test(key) && key !== 'MOCK_EXTERNAL_MCP') delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.MOCK_LLM = 'true';
process.env.MOCK_EXTERNAL_MCP = 'true';
process.env.REPO_ROOT_PATH = fileURLToPath(new URL('../..', import.meta.url));
globalThis.fetch = deny;
net.connect = deny; net.createConnection = deny; net.Socket.prototype.connect = deny;
tls.connect = deny;
http.request = deny; http.get = deny; https.request = deny; https.get = deny;
dns.lookup = deny; dns.resolve = deny;
dns.promises.lookup = deny; dns.promises.resolve = deny;
dns.promises.Resolver.prototype.resolve4 = deny;
if (process.env.BRAG_OFFLINE_MOCK_SUITE === 'true') {
  for (const key of ['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync', 'fork']) childProcess[key] = deny;
}
syncBuiltinESMExports();
