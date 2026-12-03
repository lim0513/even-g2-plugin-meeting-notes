import { defineConfig, type Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

/**
 * 开发期导出口：模拟器（Tauri + WebView2）里 navigator.share 直接失败、<a download> 也没动静
 * （实测），在 PC 上根本拿不到导出的文件。dev server 加一条 POST /__export?name=xxx，
 * 把文件写到 apps/meeting-notes/exports/（已 gitignore）。只在 `npm run dev` 存在，
 * 打包产物里没有这段（share.ts 用 import.meta.env.DEV 守着）。
 */
function devExport(): Plugin {
  return {
    name: 'meeting-notes-dev-export',
    configureServer(server) {
      server.middlewares.use('/__export', (req, res) => {
        const url = new URL(req.url ?? '/', 'http://x')
        // GET /__export/<文件名>：把写好的文件按"附件"送回去，给系统浏览器弹正常的下载
        if (req.method === 'GET') {
          const name = decodeURIComponent(url.pathname.replace(/^\/+/, '')).replace(/[\\/:*?"<>|]/g, '_')
          const file = path.resolve(__dirname, 'exports', name)
          if (!name || !fs.existsSync(file)) { res.statusCode = 404; res.end('not found'); return }
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
          res.setHeader('Content-Length', String(fs.statSync(file).size))
          fs.createReadStream(file).pipe(res)
          return
        }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        const name = (url.searchParams.get('name') ?? 'export.bin').replace(/[\\/:*?"<>|]/g, '_')
        const dir = path.resolve(__dirname, 'exports')
        fs.mkdirSync(dir, { recursive: true })
        const file = path.join(dir, name)
        const out = fs.createWriteStream(file)
        req.pipe(out)
        out.on('finish', () => {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ path: file }))
        })
        out.on('error', (e) => { res.statusCode = 500; res.end(String(e)) })
      })
    },
  }
}

export default defineConfig({
  server: { host: true, port: 5175, strictPort: true },
  build: { target: 'esnext' },
  // 版本号打进界面：手机上装的是哪一版一眼能看出来（根 CLAUDE.md 的教训）
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [devExport()],
})
