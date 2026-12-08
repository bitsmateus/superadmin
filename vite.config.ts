import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { execSync } from 'node:child_process'

/** Data e hora do build (horário de Brasília), ex.: "08/12 12:31". */
function horaDoBuild(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date())
    .replace(',', '')
}

/**
 * Versão mostrada no menu: 1.<nº de commits>. No build do servidor (Docker) o git pode não existir, a pasta pode
 * ter outro dono (safe.directory) ou o clone pode ser raso (contagem errada) — aí mostra a data/hora do build, pra
 * sempre dar pra saber se a versão nova já entrou no ar.
 */
function getAppVersion(): string {
  const git = (cmd: string) =>
    execSync(`git -c safe.directory=* ${cmd}`, { timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  try {
    if (git('rev-parse --is-shallow-repository') === 'true') throw new Error('clone raso')
    return `1.${git('rev-list --count HEAD')}`
  } catch {
    return `1.0 (${horaDoBuild()})`
  }
}

const PROXY_SERVERS = [
  { id: 'chat', target: 'https://chatapi.nxsystems.com.br' },
  { id: 'app', target: 'https://appapi.nxsystems.com.br' },
  { id: 'web', target: 'https://webapi.nxsystems.com.br' },
  { id: 'asaas', target: 'https://api.asaas.com' },
  { id: 'asaas-sandbox', target: 'https://sandbox.asaas.com/api' },
]

export default defineConfig(() => {
  const proxy: Record<
    string,
    {
      target: string
      changeOrigin: boolean
      secure: boolean
      rewrite: (p: string) => string
    }
  > = Object.fromEntries(
    PROXY_SERVERS.map((s) => [
      `/_proxy/${s.id}`,
      {
        target: s.target,
        changeOrigin: true,
        secure: true,
        rewrite: (p: string) => p.replace(`/_proxy/${s.id}`, ''),
      },
    ]),
  )

  return {
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(getAppVersion()),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      host: true,
      proxy,
    },
  }
})
