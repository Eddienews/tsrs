// Types for the parts of extensions.mjs the tests use.

export interface SkillInfo {
  id: string
  name: string
  description: string
  source: string
}

export interface PluginInfo {
  id: string
  name: string
  description?: string
}

export interface ExampleInfo {
  id: string
  name: string
  description: string
  installed: boolean
}

export function extensionsRoot(): string
export function examplesRoot(): string
export function listSkills(root?: string): Promise<SkillInfo[]>
export function listPlugins(root?: string): Promise<PluginInfo[]>
export function listExamples(root?: string, examples?: string): Promise<{ skills: ExampleInfo[]; plugins: ExampleInfo[] }>
export function installExample(root: string, examples: string, kind: 'skill' | 'plugin', id: string): Promise<unknown>
