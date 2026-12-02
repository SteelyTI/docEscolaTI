/**
 * Ids dos usuários de demonstração (dados inventados). São UUIDs porque o banco do FastAPI exige
 * UUID no `sub` do JWT. Os mesmos valores estão em scripts/semear-anuncios.mjs.
 */
export const ID_ANA = '11111111-1111-4111-8111-111111111111'
export const ID_BRUNO = '22222222-2222-4222-8222-222222222222'
export const ID_CARLA = '33333333-3333-4333-8333-333333333333'

/**
 * Id de quem se cadastra no login simulado, derivado do e-mail (SHA-256 em formato de UUID).
 * A conta simulada some ao fechar a aba, mas o banco continua com ela: recadastrar o mesmo
 * e-mail precisa chegar ao mesmo id, senão a API responde que o e-mail já é de outra conta.
 */
export async function idDoEmail(email: string): Promise<string> {
  const dados = new TextEncoder().encode(email.trim().toLowerCase())
  const resumo = new Uint8Array(await crypto.subtle.digest('SHA-256', dados))
  const hex = Array.from(resumo.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
  // Posições fixas do formato UUID: versão 4 e variante 8.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}
