#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'node_modules/electron/dist')
const name = 'LLM Platform Desktop'
const targetBundle = join(distDir, `${name}.app`)
const pathFile = join(root, 'node_modules/electron/path.txt')

if (process.platform !== 'darwin' || !existsSync(distDir)) process.exit(0)

const oldBundle = join(distDir, 'Electron.app')
if (existsSync(oldBundle) && !existsSync(targetBundle)) {
  renameSync(oldBundle, targetBundle)
  console.log(`已将开发用应用包重命名为 ${name}.app`)
}

const plist = join(targetBundle, 'Contents/Info.plist')
if (!existsSync(plist)) {
  console.error(`未找到 ${plist}`)
  process.exit(1)
}

for (const [key, value] of [
  ['CFBundleName', name],
  ['CFBundleDisplayName', name],
  ['CFBundleIdentifier', 'com.jiashaoying.llm-platform-desktop'],
  ['CFBundleIconFile', 'app.icns'],
]) {
  const result = spawnSync('plutil', ['-replace', key, '-string', value, plist], { encoding: 'utf8' })
  if (result.status !== 0) {
    console.error(`修改 ${key} 失败：`, result.stderr || result.error)
    process.exit(1)
  }
}

const iconSource = join(root, 'assets/app.icns')
if (existsSync(iconSource)) {
  copyFileSync(iconSource, join(targetBundle, 'Contents/Resources/app.icns'))
}

const relativePath = `${name}.app/Contents/MacOS/Electron`
if (!existsSync(pathFile) || readFileSync(pathFile, 'utf8') !== relativePath) {
  writeFileSync(pathFile, relativePath)
}

const signed = spawnSync('codesign', ['--force', '--deep', '--sign', '-', targetBundle], { encoding: 'utf8' })
if (signed.status !== 0) {
  console.error('应用包重签名失败：', signed.stderr || signed.error)
  process.exit(1)
}

console.log(`开发模式应用名已设置为 ${name}`)
