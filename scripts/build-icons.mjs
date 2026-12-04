#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const setDir = join(root, 'assets/AppIcon.appiconset')
const png = (name) => readFileSync(join(setDir, name))

function buildIcns() {
  const entries = [
    ['ic04', png('icon_16x16.png')],
    ['ic05', png('icon_32x32.png')],
    ['ic07', png('icon_128x128.png')],
    ['ic08', png('icon_256x256.png')],
    ['ic09', png('icon_512x512.png')],
    ['ic10', png('icon_512x512@2x.png')],
  ]
  const body = Buffer.concat(entries.map(([type, data]) => {
    const header = Buffer.alloc(8)
    header.write(type, 0, 4, 'ascii')
    header.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([header, data])
  }))
  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(body.length + 8, 4)
  writeFileSync(join(root, 'assets/app.icns'), Buffer.concat([header, body]))
}

function buildIco() {
  const images = [
    [16, png('icon_16x16.png')],
    [32, png('icon_32x32.png')],
    [64, png('icon_32x32@2x.png')],
    [128, png('icon_128x128.png')],
    [256, png('icon_256x256.png')],
  ]
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  let offset = 6 + images.length * 16
  const directory = []
  for (const [size, data] of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size === 256 ? 0 : size, 0)
    entry.writeUInt8(size === 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2)
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    directory.push(entry)
    offset += data.length
  }
  writeFileSync(join(root, 'assets/app.ico'), Buffer.concat([header, ...directory, ...images.map(([, data]) => data)]))
}

buildIcns()
buildIco()
console.log('已生成 assets/app.icns 与 assets/app.ico')
