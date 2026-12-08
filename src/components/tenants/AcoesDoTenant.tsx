import * as React from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { TenantForm, TenantFormValues } from '@/components/tenants/TenantForm'
import { TaggedTenant, useDeleteTenantApi, useUpdateTenant } from '@/hooks/useTenants'
import { getServerById } from '@/store/authStore'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { extractErrorMessage } from '@/api/client'
import { asText, cn } from '@/lib/utils'
import { atualizarTenantComIdentidade, documentoDoCliente, pedidoDeAtualizacaoDoTenant } from '@/lib/dadosDoTenantParaAtualizar'
import { useClients } from '@/hooks/useClients'

/**
 * Ações de um tenant (abrir o sistema, editar, excluir) — as mesmas da antiga tela de Tenants, agora
 * usadas também na lista unificada de Clientes. Os modais de editar/excluir vêm em `modais`.
 */
export function useAcoesDoTenant() {
  const updateMut = useUpdateTenant()
  const deleteMut = useDeleteTenantApi()
  const clientes = useClients()
  const [editing, setEditing] = React.useState<TaggedTenant | null>(null)
  const [deleting, setDeleting] = React.useState<TaggedTenant | null>(null)

  const abrirSistema = (t: TaggedTenant) => {
    const server = getServerById(t._serverId)
    if (!server?.loginUrl) {
      toast.error('URL de login do servidor não configurada')
      return
    }
    const opened = window.open(server.loginUrl, '_blank', 'noopener,noreferrer')
    if (!opened) {
      toast.error('Pop-up bloqueado — libere para abrir o sistema')
    }
  }

  const onEditSubmit = async (values: TenantFormValues) => {
    if (!editing) return
    const server = getServerById(editing._serverId)
    if (!server) {
      toast.error('Servidor da linha não encontrado em Configurações')
      return
    }
    try {
      // O identity do tenant é obrigatório pro NX (ERR_TENANT_IDENTITY_REQUIRED) — vai junto com os dados atuais; se
      // estiver vazio lá, vai o CNPJ/CPF do cliente ligado a esse tenant (ou o ID do tenant).
      const cliente = clientes.find(
        (c) => c.tenantServerId === editing._serverId && String(c.tenantId) === String(editing.id),
      )
      const pedido = pedidoDeAtualizacaoDoTenant(editing, { ...values }, { id: editing.id, documento: documentoDoCliente(cliente) })
      await atualizarTenantComIdentidade((payload) => updateMut.mutateAsync({ server, payload }), pedido, {
        identityOriginal: editing.identity,
        mensagemDoErro: (e) => extractErrorMessage(e),
      })
      toast.success('Tenant atualizado')
      setEditing(null)
    } catch (err) {
      toast.error(extractErrorMessage(err))
    }
  }

  const onConfirmDelete = async () => {
    if (!deleting) return
    const server = getServerById(deleting._serverId)
    if (!server) {
      toast.error('Servidor da linha não encontrado em Configurações')
      return
    }
    try {
      await deleteMut.mutateAsync({
        server,
        payload: {
          id: deleting.id,
          tenant_id: deleting.id,
          tenant: deleting.id,
          apiId: typeof deleting.apiId === 'string' ? deleting.apiId : undefined,
        },
      })
      toast.success(`"${asText(deleting.name, 'Tenant')}" excluído`)
      setDeleting(null)
    } catch (err) {
      toast.error(extractErrorMessage(err))
    }
  }

  const modais = (
    <>
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Editar tenant${editing ? ` · ${asText(editing._serverName)}` : ''}`}
        description="Atualize os dados do tenant no servidor de origem."
        size="lg"
      >
        {editing && (
          <TenantForm
            initialTenant={editing}
            submitLabel="Salvar"
            onCancel={() => setEditing(null)}
            onSubmit={onEditSubmit}
            loading={updateMut.isPending}
          />
        )}
      </Modal>

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Excluir tenant"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={onConfirmDelete}
              loading={deleteMut.isPending}
            >
              Excluir
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/70">
          Excluir{' '}
          <span className="font-semibold text-foreground">
            {asText(deleting?.name)}
          </span>{' '}
          do servidor{' '}
          <span className="font-semibold text-accent">
            {asText(deleting?._serverName)}
          </span>
          ? Esta ação chama{' '}
          <code className="rounded bg-elevate/[0.06] px-1.5 py-0.5 text-[11px] text-foreground/80">
            /tenantDeleteApi
          </code>{' '}
          e não pode ser desfeita.
        </p>
      </Modal>
    </>
  )

  return { abrirSistema, editar: setEditing, excluir: setDeleting, modais }
}

export type ItemDoMenu =
  | { rotulo: string; icone: React.ComponentType<{ className?: string }>; to: string; perigo?: false }
  | { rotulo: string; icone: React.ComponentType<{ className?: string }>; onClick: () => void; perigo?: boolean }
  | 'separador'

/** Menu de ações (⋯) de uma linha — em portal com posição calculada (fixed), não
 * `position: absolute` dentro da linha. A tabela usa `overflow-hidden` (pros cantos
 * arredondados), então um dropdown posicionado ali dentro ficava cortado/invisível na última
 * linha visível — sobretudo com poucos resultados. O botão só ABRE (nunca fecha no próprio
 * clique, mesmo padrão do AgendamentoField): fechar clicando fora já é coberto pelo
 * useOutsideClose, que dispara no mousedown antes do onClick. */
export function MenuDaLinha({ itens }: { itens: ItemDoMenu[] }) {
  const [open, setOpen] = React.useState(false)
  const [coords, setCoords] = React.useState<{ top: number; right: number } | null>(null)
  const btnRef = React.useRef<HTMLButtonElement>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(menuRef, open, () => setOpen(false))

  // Separador sobrando no começo/fim (item escondido por permissão) não aparece.
  const visiveis = itens.filter((it, i, arr) => it !== 'separador' || (i > 0 && i < arr.length - 1 && arr[i - 1] !== 'separador'))
  if (visiveis.length === 0) return null

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation()
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setCoords({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
    setOpen(true)
  }

  const classeItem = 'flex w-full items-center gap-2 px-3 py-2 text-sm'

  return (
    <div className="relative inline-block text-left">
      <button
        ref={btnRef}
        type="button"
        aria-label="Ações"
        onClick={openMenu}
        className="rounded-md p-2.5 text-foreground/55 hover:bg-elevate/[0.06] hover:text-foreground lg:p-1.5"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && coords && createPortal(
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: coords.top, right: coords.right }}
          className="z-50 w-48 rounded-lg border border-line bg-card py-1 shadow-xl animate-fade-in"
          onClick={(e) => e.stopPropagation()}
        >
          {visiveis.map((it, i) => {
            if (it === 'separador') return <div key={`sep-${i}`} className="my-1 border-t border-line" />
            const Icone = it.icone
            if ('to' in it) {
              return (
                <Link
                  key={it.rotulo}
                  to={it.to}
                  className={cn(classeItem, 'text-foreground/80 hover:bg-elevate/[0.05]')}
                  onClick={() => setOpen(false)}
                >
                  <Icone className="h-3.5 w-3.5" />
                  {it.rotulo}
                </Link>
              )
            }
            return (
              <button
                key={it.rotulo}
                type="button"
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
                className={cn(
                  classeItem,
                  it.perigo ? 'text-danger hover:bg-danger/10' : 'text-foreground/80 hover:bg-elevate/[0.05]',
                )}
              >
                <Icone className="h-3.5 w-3.5" />
                {it.rotulo}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}
