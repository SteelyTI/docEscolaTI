import { ApiError } from './http'

/**
 * Chave de idempotência por intenção (ADR-14): se a resposta se perde (rede ou erro 5xx), repetir a
 * mesma operação com o mesmo corpo usa a mesma chave, e o servidor não executa duas vezes.
 * Resposta definitiva (sucesso ou 4xx) encerra a intenção.
 */
const VALIDADE_MS = 10 * 60_000
const pendentes = new Map<string, { chave: string; em: number }>()

const incerto = (erro: unknown) =>
  !(erro instanceof ApiError) || erro.status === 0 || erro.status >= 500 || erro.code === 'IDEMPOTENCY_IN_PROGRESS'

export async function comChave<T>(operacao: string, corpo: unknown, chamar: (chave: string) => Promise<T>): Promise<T> {
  const id = `${operacao} ${JSON.stringify(corpo ?? null)}`
  const anterior = pendentes.get(id)
  const atual = anterior && Date.now() - anterior.em < VALIDADE_MS ? anterior : { chave: crypto.randomUUID(), em: Date.now() }
  pendentes.set(id, atual)
  try {
    const resposta = await chamar(atual.chave)
    pendentes.delete(id)
    return resposta
  } catch (erro) {
    if (!incerto(erro)) pendentes.delete(id)
    throw erro
  }
}

/** Ao sair da conta: a intenção de uma pessoa não vale para a próxima. */
export const esquecerIntencoes = () => pendentes.clear()
