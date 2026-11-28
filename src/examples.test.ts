import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { installExample, listExamples, listSkills } from '../server/extensions.mjs'

const examples = resolve('exemplos')
let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'tsrs-examples-'))
})
afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

test('every example plugin installs, and every skill it brings has a name and a description', async () => {
  const { plugins } = await listExamples(root, examples)
  expect(plugins.length).toBeGreaterThan(0)
  for (const p of plugins) await installExample(root, examples, 'plugin', p.id)
  const after = await listExamples(root, examples)
  expect(after.plugins.every((p) => p.installed)).toBe(true)
  for (const s of await listSkills(root)) {
    expect(s.name, s.id).not.toBe('')
    expect(s.description, s.id).not.toBe('')
  }
})

test('Hallmark and Emil Kowalski\'s skills come as examples, with Hallmark kept off videos', async () => {
  const skills = await listSkills(root)
  const hallmark = skills.find((s) => s.id === 'hallmark:hallmark')
  expect(hallmark?.description).toContain('never for motion videos')
  const emil = skills.filter((s) => s.id.startsWith('emil-kowalski-skills:'))
  expect(emil).toHaveLength(19)
  expect(emil.map((s) => s.name)).toEqual(expect.arrayContaining(['animate', 'review-animations', 'choreograph', 'break-ui']))
})
