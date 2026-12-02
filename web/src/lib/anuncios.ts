import { CircuitBoard, Cpu, Fan, Gpu, HardDrive, MemoryStick, Package, PlugZap, type LucideIcon } from 'lucide-react'

/** Categorias e condições aceitas pelo backend (EDTS-373), com rótulos em português. */
export const CATEGORIAS: ReadonlyArray<{ valor: string; rotulo: string; icone: LucideIcon }> = [
  { valor: 'gpu', rotulo: 'Placa de vídeo', icone: Gpu },
  { valor: 'cpu', rotulo: 'Processador', icone: Cpu },
  { valor: 'ram', rotulo: 'Memória', icone: MemoryStick },
  { valor: 'storage', rotulo: 'Armazenamento', icone: HardDrive },
  { valor: 'motherboard', rotulo: 'Placa-mãe', icone: CircuitBoard },
  { valor: 'psu', rotulo: 'Fonte', icone: PlugZap },
  // Nomes da migration 0007 (public.hardware_categories).
  { valor: 'cpu_cooler', rotulo: 'Coolers e Water Coolers', icone: Fan },
  { valor: 'case_fan', rotulo: 'Ventoinhas (Fans)', icone: Fan },
  { valor: 'case_chassis', rotulo: 'Gabinetes', icone: Package },
  { valor: 'other', rotulo: 'Outros Componentes e Periféricos', icone: Package },
]

export const CONDICOES = [
  { valor: 'NOVO', rotulo: 'Novo' },
  { valor: 'SEMINOVO', rotulo: 'Seminovo' },
  { valor: 'USADO', rotulo: 'Usado' },
  { valor: 'DEFEITO_SUCATA', rotulo: 'Com defeito' },
] as const

export const categoria = (valor: string) => CATEGORIAS.find((c) => c.valor === valor) ?? { valor, rotulo: valor, icone: Package }
export const rotuloCondicao = (valor: string) => CONDICOES.find((c) => c.valor === valor)?.rotulo ?? valor

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

/** 175000 → "R$ 1.750,00" (valores em centavos, ADR-13). */
export const preco = (centavos: number) => moeda.format(centavos / 100)

/**
 * Converte o valor digitado em centavos, no jeito brasileiro: "1.750" e "1.750,00" → 175000,
 * "17,5" → 1750. Também aceita "R$ 1.750,00", "17.50" e "1,750.00". Devolve null para o que
 * não for um valor claro: sinal de menos, letras, mais de 2 casas decimais ou milhar mal escrito
 * (antes, "1.750" virava R$ 1,75 e "10,999" era arredondado sem aviso).
 */
export function centavosDe(texto: string): number | null {
  const limpo = texto.replace(/R\$/gi, '').replace(/\s/g, '')
  if (!/^[\d.,]*\d[\d.,]*$/.test(limpo)) return null
  const virgula = limpo.lastIndexOf(',')
  const ponto = limpo.lastIndexOf('.')
  let inteiro = limpo
  let decimal = ''
  let milhar: '.' | ',' | null = null
  if (virgula > ponto) {
    // pt-BR: a última vírgula separa os centavos; pontos antes dela são de milhar.
    inteiro = limpo.slice(0, virgula)
    decimal = limpo.slice(virgula + 1)
    milhar = '.'
  } else if (ponto > -1 && virgula > -1) {
    // "1,750.00": vírgula de milhar e ponto decimal.
    inteiro = limpo.slice(0, ponto)
    decimal = limpo.slice(ponto + 1)
    milhar = ','
  } else if (ponto > -1) {
    // Só pontos: "1.750" e "1.000.000" são milhar; "17.5" e "17.50" são centavos.
    if (/^\d{1,3}(\.\d{3})+$/.test(limpo)) milhar = '.'
    else {
      inteiro = limpo.slice(0, ponto)
      decimal = limpo.slice(ponto + 1)
    }
  }
  if (decimal.length > 2 || !/^\d*$/.test(decimal)) return null
  if (milhar && !/^\d*$/.test(inteiro)) {
    const grupos = milhar === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/
    if (!grupos.test(inteiro)) return null
    inteiro = inteiro.split(milhar).join('')
  }
  if (!/^\d*$/.test(inteiro) || (!inteiro && !decimal)) return null
  const centavos = Number(inteiro || '0') * 100 + Number(decimal.padEnd(2, '0'))
  return Number.isSafeInteger(centavos) ? centavos : null
}

/** Teto de preço do backend (MAX_PRICE_CENTS em backend/app/schemas/anuncio.py): R$ 1.000.000,00. */
export const PRECO_MAXIMO_CENTAVOS = 100_000_000

/** Valida o preço de um anúncio (criar e editar): mesma regra nos dois lugares. */
export function erroDePreco(texto: string): string | null {
  if (!texto.trim()) return 'Informe o preço em reais.'
  const centavos = centavosDe(texto)
  if (centavos === null) return 'Use só números, com vírgula para os centavos. Ex.: 1.750,00'
  if (centavos <= 0) return 'O preço precisa ser maior que zero.'
  if (centavos > PRECO_MAXIMO_CENTAVOS) return `O preço máximo é ${preco(PRECO_MAXIMO_CENTAVOS)}.`
  return null
}

/** Faixa de preço de anúncios parecidos (GET /offers/price-reference). */
export type FaixaPreco = { minCents: number; maxCents: number }

/**
 * STY016-RN04: preço muito fora da referência de mercado pede confirmação. "Muito fora" é menos
 * da metade do menor preço ou mais do dobro do maior preço de anúncios parecidos.
 */
export function precoForaDaFaixa(centavos: number | null, faixa: FaixaPreco | undefined): 'abaixo' | 'acima' | null {
  if (!faixa || centavos === null || centavos <= 0) return null
  if (centavos < faixa.minCents / 2) return 'abaixo'
  if (centavos > faixa.maxCents * 2) return 'acima'
  return null
}

/** Cidades de referência para quem não quer compartilhar a localização (o servidor arredonda, RB-06). */
export const CIDADES_REFERENCIA = [
  { nome: 'Maringá', uf: 'PR', lat: -23.4205, lon: -51.9333 },
  { nome: 'Londrina', uf: 'PR', lat: -23.3045, lon: -51.1696 },
  { nome: 'Curitiba', uf: 'PR', lat: -25.4284, lon: -49.2733 },
] as const

export const boostAtivo = (ate?: string | null) => Boolean(ate && Date.parse(ate) > Date.now())
