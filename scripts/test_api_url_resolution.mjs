import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const { resolveApiBaseUrl, PRODUCTION_API_BASE_URL, DEV_API_BASE_URL } = await import(
  pathToFileURL(path.join(rootDir, 'frontend/src/utils/apiConfig.ts')).href
);

const axiosModule = await import(
  pathToFileURL(path.join(rootDir, 'frontend/node_modules/axios/index.js')).href
);
const axios = axiosModule.default;

// 1. Verify production & dev resolution rules
assert.equal(
  resolveApiBaseUrl({ isProd: true }),
  'https://campusgpt-backend-q4cm.onrender.com/api',
  'Production build with unset VITE_API_BASE_URL must resolve to Render /api'
);

assert.equal(
  resolveApiBaseUrl({ envBaseUrl: 'https://campusgpt-backend-q4cm.onrender.com', isProd: true }),
  'https://campusgpt-backend-q4cm.onrender.com/api',
  'Bare Render origin without /api must be normalized to include /api'
);

assert.equal(
  resolveApiBaseUrl({ envBaseUrl: 'https://campusgpt-backend-q4cm.onrender.com/', isProd: true }),
  'https://campusgpt-backend-q4cm.onrender.com/api',
  'Bare Render origin with trailing slash must be normalized to include /api'
);

assert.equal(
  resolveApiBaseUrl({ envBaseUrl: 'https://campusgpt-backend-q4cm.onrender.com/api/', isProd: true }),
  'https://campusgpt-backend-q4cm.onrender.com/api',
  'Render /api with trailing slash must strip trailing slash'
);

assert.equal(
  resolveApiBaseUrl({ envBaseUrl: '', isProd: false }),
  DEV_API_BASE_URL,
  'Development mode without VITE_API_BASE_URL should use /api for Vite dev proxy'
);

// 2. Verify full Axios URI resolution against Express routes
const prodBaseUrl = resolveApiBaseUrl({ isProd: true });
const prodClient = axios.create({ baseURL: prodBaseUrl });
assert.equal(
  prodClient.getUri({ url: '/chat' }),
  'https://campusgpt-backend-q4cm.onrender.com/api/chat'
);
assert.equal(
  prodClient.getUri({ url: '/chat/history' }),
  'https://campusgpt-backend-q4cm.onrender.com/api/chat/history'
);
assert.equal(
  prodClient.getUri({ url: '/health' }),
  'https://campusgpt-backend-q4cm.onrender.com/api/health'
);
assert.equal(
  prodClient.getUri({ url: '/documents' }),
  'https://campusgpt-backend-q4cm.onrender.com/api/documents'
);

// 3. Verify built production bundle embeds the Render backend URL and diagnostic
const assetsDir = path.join(rootDir, 'frontend/dist/assets');
assert.ok(fs.existsSync(assetsDir), 'frontend/dist/assets directory must exist (run npm run build)');
const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
assert.ok(jsFiles.length > 0, 'At least one JS bundle must exist in frontend/dist/assets');

const bundleContent = jsFiles
  .map((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8'))
  .join('\n');

assert.ok(
  bundleContent.includes(PRODUCTION_API_BASE_URL),
  `Built production bundle must contain ${PRODUCTION_API_BASE_URL}`
);
assert.ok(
  bundleContent.includes('[CampusGPT] API Base URL:'),
  'Built production bundle must contain safe startup API base URL diagnostic'
);
assert.ok(
  !bundleContent.includes('baseURL:"/api"'),
  'Built production bundle must NOT fall back to baseURL:"/api"'
);

// 4. Verify api.ts uses import.meta.env.VITE_API_BASE_URL directly
const apiTsContent = fs.readFileSync(path.join(rootDir, 'frontend/src/services/api.ts'), 'utf8');
assert.ok(
  apiTsContent.includes('import.meta.env.VITE_API_BASE_URL'),
  'api.ts must read import.meta.env.VITE_API_BASE_URL directly for Vite static replacement'
);

console.log('ALL PRODUCTION API URL RESOLUTION TESTS PASSED');
