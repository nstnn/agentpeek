// Checks the agent-facing documents against the code they describe, so they cannot drift silently:
// links resolve, npm scripts and helper commands exist, and the verification map keeps its shape.
import { lstatSync, readdirSync, readFileSync, realpathSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const skill = join(root, '.agents/skills/verify-agentpeek')
const featuresDir = join(skill, 'features')
const read = (path) => readFileSync(path, 'utf8')

const featureFiles = readdirSync(featuresDir)
  .filter((name) => name.endsWith('.md') && name !== 'README.md')
  .sort()
const documents = [
  'AGENTS.md',
  'README.md',
  'DEVELOPMENT.md',
  'REMOTE_VIEW.md',
  'SECURITY.md',
  'scripts/fixture/README.md',
  relative(root, join(skill, 'SKILL.md')),
  relative(root, join(featuresDir, 'README.md')),
  ...featureFiles.map((name) => relative(root, join(featuresDir, name)))
]

/** Text outside fenced code blocks, where Markdown links live. */
const prose = (text) => text.replace(/^```[\s\S]*?^```/gm, '')

describe('agent-facing documents', () => {
  it.each(documents)('%s links only to files that exist', (document) => {
    const missing = []
    for (const [, target] of prose(read(join(root, document))).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue
      const path = resolve(dirname(join(root, document)), decodeURI(target.split('#')[0]))
      const inside = relative(root, path)
      // docs/ and plan/ are local and ignored by Git, so other checkouts do not have them.
      if (/^(docs|plan)(\/|$)/.test(inside)) continue
      if (!existsSync(path)) missing.push(target)
    }
    expect(missing).toEqual([])
  })

  it.each(documents)('%s names only npm scripts that exist', (document) => {
    const scripts = Object.keys(JSON.parse(read(join(root, 'package.json'))).scripts)
    const named = [...read(join(root, document)).matchAll(/npm run ([a-z][\w:-]*)/g)].map(
      ([, name]) => name
    )
    expect(named.filter((name) => !scripts.includes(name))).toEqual([])
  })

  it.each(documents)('%s names only helper commands that exist', (document) => {
    const helper = read(join(skill, 'scripts/agentpeek.mjs'))
    const commands = new Set(
      [...helper.matchAll(/^\s*case '([a-z-]+)':/gm)].map(([, name]) => name)
    )
    const named = [
      ...read(join(root, document)).matchAll(/scripts\/agentpeek\.mjs ([a-z][a-z-]*)(?=[\s`"])/g)
    ].map(([, name]) => name)
    expect(named.filter((name) => !commands.has(name))).toEqual([])
  })
})

describe('verify-agentpeek skill', () => {
  it('is reachable from .claude/skills through a symlink, so there is one copy', () => {
    const link = join(root, '.claude/skills/verify-agentpeek')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(realpathSync(link)).toBe(realpathSync(skill))
  })

  it('lists every feature file in the verification map', () => {
    const index = read(join(featuresDir, 'README.md'))
    const listed = [...index.matchAll(/\]\(\.\/([\w-]+\.md)\)/g)].map(([, name]) => name).sort()
    expect(listed).toEqual(featureFiles)
  })

  it.each(featureFiles)('%s follows the feature entry contract', (name) => {
    const text = read(join(featuresDir, name))
    const lines = text.split('\n')
    expect(lines[0]).toMatch(/^# \S/)
    const firstBlock = lines.slice(1).find((line) => line.trim() !== '')
    expect(firstBlock, 'one paragraph describing the user-visible behavior').toMatch(/^[^#\-|`]/)
    const sections = [...prose(text).matchAll(/^## (.+)$/gm)].map(([, title]) => title.trim())
    expect(sections).toEqual([
      'Sub-features',
      'How to get to it (user POV)',
      'Driving it with agentpeek.mjs',
      'Gotchas'
    ])
    const driving = text.split(/^## Driving it with agentpeek\.mjs$/m)[1]
    expect(driving.trimStart()).toMatch(/^Preconditions:/)
  })
})
