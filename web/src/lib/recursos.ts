import rotasBackend from '@/api/rotas-backend.json'

/**
 * O que o servidor oferece de verdade. A fonte é o contrato do FastAPI (rotas-backend.json, gerado
 * por `npm run api:types`): tela sem rota no contrato não aparece no menu e não é simulada.
 * Só a demonstração explícita (VITE_API_MOCK=tudo) e os testes usam a API simulada.
 */
export const modoDemonstracao = () =>
  import.meta.env.VITE_API_MOCK === 'tudo' ||
  import.meta.env.VITE_API_MOCK === 'true' ||
  (import.meta.env.MODE === 'test' && import.meta.env.VITE_API_MOCK !== 'nao')

const ROTAS: ReadonlySet<string> = new Set(rotasBackend.rotas)

/** Rotas que cada recurso precisa, do jeito que aparecem (ou apareceriam) no contrato. */
export const RECURSOS = {
  perfil: ['/me/profile'],
  seguranca: ['/me/security'],
  excluirConta: ['/lgpd/solicitar-exclusao'],
  loginPorCodigo: ['/auth/otp', '/auth/otp/verify'],
  reativarConta: ['/auth/reactivate'],
  segundoFator: ['/auth/login/2fa'],
  cancelarPedido: ['/orders/{order_id}/cancel'],
  avaliarPedido: ['/orders/{order_id}/review'],
  leiloes: ['/leiloes/', '/leiloes/{auction_id}', '/leiloes/{auction_id}/lances'],
  scanner: ['/scanner/analyze'],
  desafioScanner: ['/scanner/desafios/{challenge_id}/votar'],
  impactoEsg: ['/esg/me', '/esg/plataforma', '/esg/metodologia'],
  ecopontos: ['/ong/ecopontos'],
  doacao: ['/ong/doacao'],
  referenciaPreco: ['/offers/price-reference'],
} as const satisfies Record<string, readonly string[]>

export type Recurso = keyof typeof RECURSOS

export const existeNoServidor = (recurso: Recurso) => RECURSOS[recurso].every((rota) => ROTAS.has(rota))
export const disponivel = (recurso: Recurso) => modoDemonstracao() || existeNoServidor(recurso)

/** Tela do site → recurso de que ela depende. Telas fora daqui usam só rotas que existem. */
const RECURSO_DA_TELA: ReadonlyArray<[RegExp, Recurso]> = [
  [/^\/perfil\/editar$/, 'perfil'],
  [/^\/seguranca$/, 'seguranca'],
  [/^\/conta\/excluir$/, 'excluirConta'],
  [/^\/entrar-com-codigo$/, 'loginPorCodigo'],
  [/^\/pedidos\/[^/]+\/cancelar$/, 'cancelarPedido'],
  [/^\/pedidos\/[^/]+\/avaliar$/, 'avaliarPedido'],
  [/^\/leiloes(\/|$)/, 'leiloes'],
  [/^\/scanner\/desafios\//, 'desafioScanner'],
  [/^\/scanner$/, 'scanner'],
  [/^\/impacto-esg$/, 'impactoEsg'],
  [/^\/ecopontos$/, 'ecopontos'],
  [/^\/doar$/, 'doacao'],
]

export function telaDisponivel(caminho: string): boolean {
  const achado = RECURSO_DA_TELA.find(([padrao]) => padrao.test(caminho))
  return !achado || disponivel(achado[1])
}
