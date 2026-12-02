import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from './http'
import type { EnderecoVendedor, ImpactoPessoal, MeuAnuncio } from './contratos'

/**
 * Dados do Perfil que o servidor já informa (nada inventado): meus anúncios (GET /offers/me),
 * impacto ESG (GET /esg/me) e o bairro de retirada (GET /me/address). Moedas e pedidos vêm de
 * api/negocios.ts. Reputação, avaliações e selos ainda não têm rota no backend.
 */

const passa = <T>(): { parse: (d: unknown) => T } => ({ parse: (d) => d as T })

export type ResumoAnuncios = { ativos: number; pausados: number; total: number }

/** Quantos anúncios a pessoa tem, por situação. A API devolve todos de uma vez (sem paginação). */
export function useMeusAnunciosResumo() {
  return useQuery({
    queryKey: ['perfil', 'anuncios'],
    queryFn: async (): Promise<ResumoAnuncios> => {
      const { data } = await api<{ data: MeuAnuncio[] }>('/offers/me', passa<{ data: MeuAnuncio[] }>())
      return {
        ativos: data.filter((a) => a.status === 'ATIVA').length,
        pausados: data.filter((a) => a.status === 'PAUSADA').length,
        total: data.length,
      }
    },
  })
}

/** Impacto desde o início (`period=ALL`). */
export function useImpactoEsgResumo() {
  return useQuery({
    queryKey: ['perfil', 'esg'],
    queryFn: () => api<ImpactoPessoal>('/esg/me?period=ALL', passa<ImpactoPessoal>()),
  })
}

/** Bairro de retirada. `null` quando a pessoa ainda não cadastrou (a API responde 404). */
export function useEnderecoDoPerfil() {
  return useQuery({
    queryKey: ['perfil', 'endereco'],
    queryFn: async (): Promise<EnderecoVendedor | null> => {
      try {
        return await api<EnderecoVendedor>('/me/address', passa<EnderecoVendedor>())
      } catch (erro) {
        if (erro instanceof ApiError && erro.status === 404) return null
        throw erro
      }
    },
  })
}
