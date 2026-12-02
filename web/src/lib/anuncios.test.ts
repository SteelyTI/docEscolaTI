import { describe, expect, it } from 'vitest'
import { centavosDe, erroDePreco, precoForaDaFaixa } from './anuncios'

describe('centavosDe', () => {
  it.each([
    ['150', 15000],
    ['150,00', 15000],
    ['17,5', 1750],
    ['1.750', 175000],
    ['1.750,00', 175000],
    ['R$ 1.234,56', 123456],
    ['1.000.000', 100000000],
    ['12.50', 1250],
    ['17.5', 1750],
    ['1,750.00', 175000],
    [',50', 50],
    ['0', 0],
  ])('"%s" → %i centavos', (texto, esperado) => {
    expect(centavosDe(texto)).toBe(esperado)
  })

  it.each(['', 'abc', '-50', '1e5', '10,999', '1.2.3', '1.75,00', ',', '1,2,3'])('"%s" não é um valor claro', (texto) => {
    expect(centavosDe(texto)).toBeNull()
  })
})

describe('erroDePreco', () => {
  it('aceita valores entre R$ 0,01 e R$ 1.000.000,00', () => {
    expect(erroDePreco('0,01')).toBeNull()
    expect(erroDePreco('1.000.000,00')).toBeNull()
  })
  it('recusa vazio, zero, texto e acima do teto do backend', () => {
    expect(erroDePreco('')).toMatch(/Informe o preço/)
    expect(erroDePreco('0,00')).toMatch(/maior que zero/)
    expect(erroDePreco('dez reais')).toMatch(/Use só números/)
    expect(erroDePreco('1.000.000,01')).toMatch(/R\$\s1\.000\.000,00/)
  })
})

describe('precoForaDaFaixa (STY016-RN04)', () => {
  const faixa = { minCents: 150000, maxCents: 180000 }
  it('só alerta quando o preço está muito fora da faixa', () => {
    expect(precoForaDaFaixa(160000, faixa)).toBeNull()
    expect(precoForaDaFaixa(80000, faixa)).toBeNull()
    expect(precoForaDaFaixa(74000, faixa)).toBe('abaixo')
    expect(precoForaDaFaixa(360001, faixa)).toBe('acima')
    expect(precoForaDaFaixa(74000, undefined)).toBeNull()
  })
})
