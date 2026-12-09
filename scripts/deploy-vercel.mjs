import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const projectFile = '.vercel/project.json'
if (!fs.existsSync(projectFile)) {
  throw new Error('First link the production project: npx vercel link --project sungboktime')
}
const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
if (project.projectName !== 'sungboktime') {
  throw new Error('Link the sungboktime production project before deploying. The portfolio demo is a separate project.')
}
if (!process.env.npm_execpath) throw new Error('Run this script with npm run deploy.')
const npxCli = path.join(path.dirname(process.env.npm_execpath), 'npx-cli.js')
const result = spawnSync(process.execPath, [npxCli, '--yes', 'vercel', 'deploy', '--prod'], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
