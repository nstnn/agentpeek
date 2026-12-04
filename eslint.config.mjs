import { builtinModules } from 'node:module'
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import { reactRefresh } from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

// Process boundary: only src/main/*.ts and src/preload may import Electron, and only code that
// runs in Node.js may import Node.js modules. These rules turn a wrong import into a lint error.
const boundaries = [
  {
    files: ['src/core/**'],
    allowNode: false,
    message: 'src/core is pure TypeScript: no Node.js or Electron imports.'
  },
  {
    files: ['src/main/sessions/**'],
    allowNode: true,
    message:
      'src/main/sessions is plain Node.js: only src/main/*.ts and src/preload import Electron.'
  },
  {
    files: ['src/shared/**'],
    allowNode: false,
    message: 'src/shared holds types for both processes: no Node.js or Electron imports.'
  },
  {
    files: ['src/renderer/**'],
    allowNode: false,
    message: 'The renderer has no Node.js or Electron access. Use window.agentpeek instead.'
  },
  {
    files: ['remote/web/src/**'],
    allowNode: false,
    // The page runs in a browser on another device: it shares only src/core with the desktop.
    denyDesktop: true,
    message: 'The Remote View page may import only its own files, src/core and React.'
  }
]

function boundaryRule({ files, allowNode, denyDesktop = false, message }) {
  const paths = [{ name: 'electron', message }]
  const patterns = []
  if (!allowNode) {
    paths.push(...builtinModules.map((name) => ({ name, message })))
    patterns.push({ group: ['node:*'], message })
  }
  if (denyDesktop) {
    patterns.push({
      group: ['**/src/main/**', '**/src/preload/**', '**/src/renderer/**', '**/src/shared/**'],
      message
    })
  }
  return { files, rules: { 'no-restricted-imports': ['error', { paths, patterns }] } }
}

// Project rules from AGENTS.md that a lint can check. They use typescript-eslint's copy of
// no-restricted-imports, so they add to the boundary rule above instead of replacing it, and
// type-only imports stay allowed. Each file gets exactly one of the groups below.
const SOURCES = ['src/**/*.{ts,tsx}', 'remote/web/src/**/*.{ts,tsx}']
const TESTS = [
  '**/*.test.{ts,tsx}',
  '**/*test-support.ts',
  '**/test-records.ts',
  '**/test-setup.ts'
]
const ACCESS_GATE = ['src/main/sessions/access.ts']
const STATE_STORE = ['src/main/sessions/state-store.ts']
const SQLITE_READER = ['src/main/sessions/antigravity-workspaces.ts']
const LOOPBACK_SERVERS = [
  'src/main/remote/listener.ts',
  'src/main/remote/preview/preview-server.ts'
]

const withNode = (names) => names.flatMap((name) => [name, `node:${name}`])
const noNetwork = withNode(['http', 'https', 'net', 'tls', 'dgram', 'http2'])
  .concat(['undici', 'ws'])
  .map((name) => ({
    name,
    message:
      'AgentPeek makes no network requests. Only the Remote View listener and the preview server open a loopback server.'
  }))
const serverOnly = [
  ...noNetwork.filter((rule) => rule.name !== 'node:http'),
  {
    name: 'node:http',
    allowImportNames: ['createServer'],
    message: 'The loopback servers may only create a server, never send a request.'
  }
]
const noSqlite = [
  {
    name: 'node:sqlite',
    message:
      'Only antigravity-workspaces.ts opens SQLite, on an in-memory copy read through the access gate.'
  }
]
const noBackgroundFeatures = [
  {
    name: 'electron',
    importNames: ['Tray', 'autoUpdater', 'crashReporter', 'net', 'netLog'],
    message: 'AgentPeek has no tray or menu bar item, auto-update, telemetry, or network requests.'
  }
]
const fsOnly = (allowImportNames) =>
  withNode(['fs', 'fs/promises']).map((name) => ({
    name,
    allowImportNames,
    message:
      'Tool files are opened only through access.ts (allowlisted, read-only). Other session code may only list, stat and watch; AgentPeek writes only its own state in state-store.ts.'
  }))
const discoveryFsOnly = fsOnly(['constants', 'lstat', 'readdir', 'realpath', 'stat', 'watch'])

function projectRules(files, ignores, paths) {
  return {
    files,
    ignores: [...TESTS, ...ignores],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { paths: paths.map((path) => ({ ...path, allowTypeImports: true })) }
      ]
    }
  }
}

const projectImportRules = [
  projectRules(
    ['src/main/sessions/**/*.ts'],
    [...ACCESS_GATE, ...STATE_STORE, ...SQLITE_READER],
    [...noNetwork, ...noSqlite, ...noBackgroundFeatures, ...discoveryFsOnly]
  ),
  projectRules(
    ACCESS_GATE,
    [],
    [...noNetwork, ...noSqlite, ...fsOnly(['constants', 'open', 'realpath'])]
  ),
  projectRules(STATE_STORE, [], [...noNetwork, ...noSqlite]),
  projectRules(SQLITE_READER, [], [...noNetwork, ...discoveryFsOnly]),
  projectRules(LOOPBACK_SERVERS, [], [...serverOnly, ...noSqlite, ...noBackgroundFeatures]),
  projectRules(
    SOURCES,
    ['src/main/sessions/**', ...LOOPBACK_SERVERS],
    [...noNetwork, ...noSqlite, ...noBackgroundFeatures]
  ),
  {
    // Conversation text is never logged, so nothing in the app logs at all.
    files: SOURCES,
    ignores: TESTS,
    rules: { 'no-console': 'error' }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: TESTS,
    rules: {
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: 'AgentPeek makes no network requests.'
        }))
      ],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'fetch', message: 'AgentPeek makes no network requests.' },
        {
          object: 'globalThis',
          property: 'fetch',
          message: 'AgentPeek makes no network requests.'
        }
      ]
    }
  },
  {
    files: ['src/main/**/*.ts'],
    ignores: TESTS,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='setLoginItemSettings']",
          message: 'AgentPeek runs only when the user opens it: no login item.'
        }
      ]
    }
  }
]

export default defineConfig(
  {
    ignores: ['out/', 'dist/', 'coverage/', 'plan/', 'docs/', 'test-results/', 'playwright-report/']
  },

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    }
  },
  {
    // Plain JavaScript files (like this one) are not part of a TypeScript project.
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked]
  },

  {
    files: ['src/renderer/**/*.{ts,tsx}', 'remote/web/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite()],
    rules: {
      // Message text must never be inserted as raw HTML.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Do not render raw HTML. Render text through React instead.'
        }
      ]
    }
  },

  boundaries.map(boundaryRule),
  projectImportRules,

  // Turns off style rules that Prettier handles. Keep this last.
  prettier
)
