// Draws build/logo.svg into build/icon.png and build/icon.ico, using Electron's browser engine.
// Run with: npm run icons
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'

const SIZES = [16, 24, 32, 48, 64, 128, 256]

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,<!doctype html>')
  const svg = `data:image/svg+xml;base64,${readFileSync('build/logo.svg').toString('base64')}`
  const draw = async (size) => {
    const url = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} })
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
        resolve(canvas.toDataURL('image/png'))
      }
      image.onerror = () => reject(new Error('The logo could not be drawn'))
      image.src = ${JSON.stringify(svg)}
    })`)
    return Buffer.from(url.split(',')[1], 'base64')
  }

  writeFileSync('build/icon.png', await draw(512))

  // An .ico file is a small index followed by the pictures, which may be PNGs.
  const pictures = []
  for (const size of SIZES) pictures.push(await draw(size))
  const index = Buffer.alloc(6 + 16 * SIZES.length)
  index.writeUInt16LE(1, 2)
  index.writeUInt16LE(SIZES.length, 4)
  let offset = index.length
  SIZES.forEach((size, i) => {
    const at = 6 + 16 * i
    index.writeUInt8(size % 256, at)
    index.writeUInt8(size % 256, at + 1)
    index.writeUInt16LE(1, at + 4)
    index.writeUInt16LE(32, at + 6)
    index.writeUInt32LE(pictures[i].length, at + 8)
    index.writeUInt32LE(offset, at + 12)
    offset += pictures[i].length
  })
  writeFileSync('build/icon.ico', Buffer.concat([index, ...pictures]))
  app.quit()
})
