import { apiRequest } from './client'
import type { ServerConfig } from '@/store/authStore'
import type {
  CreateApiPayload,
  CreateSessionTenantPayload,
  DeleteApiPayload,
  SessionResponse,
  ShowTenantPayload,
  StoreTenantPayload,
  Tenant,
  TenantListResponse,
  UpdateTenantPayload,
} from '@/types'

/** Tipo de sessão WhatsApp por servidor: chat → uazapi; app e web → evo. */
/**
 * Tipo de canal criado no provisionamento. Antes o App/Web usavam Evolution ('evo'), mas o
 * servidor App passou a responder ERR_CHANNEL_LIB_NOT_CONFIGURED pra 'evo' — agora todos os
 * servidores criam com uazapi. Canais 'evo' que já existem continuam funcionando como estão.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function sessionTypeForServer(_server: ServerConfig): 'uazapi' | 'evo' {
  return 'uazapi'
}

function unwrap<T = unknown>(data: unknown): T {
  if (data && typeof data === 'object' && 'data' in (data as object)) {
    const inner = (data as { data: unknown }).data
    if (inner !== undefined) return inner as T
  }
  return data as T
}

export const tenantsApi = {
  async list(server: ServerConfig): Promise<Tenant[]> {
    const data = await apiRequest<TenantListResponse | Tenant[]>(server, {
      method: 'GET',
      url: '/tenantApiListTenants',
    })
    if (Array.isArray(data)) return data
    return data.data ?? data.tenants ?? data.items ?? []
  },

  async show(server: ServerConfig, payload: ShowTenantPayload): Promise<Tenant> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantApiShowTenant',
      data: payload,
    })
    return unwrap<Tenant>(data)
  },

  async store(server: ServerConfig, payload: StoreTenantPayload): Promise<Tenant> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantApiStoreTenant',
      data: payload,
    })
    return unwrap<Tenant>(data)
  },

  async update(server: ServerConfig, payload: UpdateTenantPayload): Promise<Tenant> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantApiUpdateTenant',
      data: payload,
    })
    return unwrap<Tenant>(data)
  },

  /**
   * Tenant com a "Identidade" do NX (obrigatória pra atualizar). Se o que a tela tem não traz a Identidade, pega
   * da lista do servidor — sem mudar mais nada do que a tela já tinha.
   */
  async comIdentidade(server: ServerConfig, atual: Tenant | null | undefined, id: string | number): Promise<Tenant | undefined> {
    if (atual?.identity) return atual
    const daLista = (await tenantsApi.list(server)).find((t) => String(t.id) === String(id))
    if (!daLista) return atual ?? undefined
    return { ...daLista, ...(atual ?? {}), identity: daLista.identity }
  },

  async createApi(server: ServerConfig, payload: CreateApiPayload): Promise<unknown> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantCreateApi',
      data: payload,
    })
    return unwrap(data)
  },

  async deleteApi(server: ServerConfig, payload: DeleteApiPayload): Promise<unknown> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantDeleteApi',
      data: payload,
    })
    return unwrap(data)
  },

  async createSession(
    server: ServerConfig,
    payload: CreateSessionTenantPayload,
  ): Promise<SessionResponse> {
    const data = await apiRequest(server, {
      method: 'POST',
      url: '/tenantApiCreateSession',
      data: payload,
    })
    return unwrap<SessionResponse>(data)
  },
}
