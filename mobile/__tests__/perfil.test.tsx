import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native'
import Perfil from '../app/(abas)/perfil'
import { SessaoProvider } from '../src/SessaoContext'
import { ligarPerfilCompleto, resetarMock, mudarConta } from '../src/mock'
import { salvarTokens, lerAccess } from '../src/secureStorage'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockFoco: any = {cb: null}
jest.mock('expo-router', ()=>{
  const React = require('react')
  return {
    useRouter: ()=> ({push: mockPush, replace: mockReplace, back: jest.fn()}),
    useFocusEffect: (cb: any)=>{ mockFoco.cb = cb; React.useEffect(()=>{ cb() }, []) },
    router: {push: jest.fn(), replace: jest.fn(), back: jest.fn()},
  }
})

beforeEach(async ()=>{
  resetarMock()
  ligarPerfilCompleto()
  jest.clearAllMocks()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
})

async function abrir(){
  await render(<SessaoProvider><Perfil/></SessaoProvider>)
  await screen.findByText('Usuário Teste')
}

it('mostra os dados do perfil', async ()=>{
  await abrir()
  expect(screen.getByText('Zona 7, Maringá – PR · desde mar/2026')).toBeTruthy()
  expect(screen.getByText('E-mail verificado · 2FA ativo')).toBeTruthy()
  expect(screen.getAllByText('4,8').length).toBeGreaterThan(0)
  expect(screen.getByText('23 avaliações · 31 negociações')).toBeTruthy()
  expect(screen.getByText('Fidelidade do anúncio')).toBeTruthy()
  expect(screen.getByText('Reciclador')).toBeTruthy()
  expect(screen.getByText('Doador')).toBeTruthy()
  expect(screen.getByText('7,4 kg evitados')).toBeTruthy()
  expect(screen.getByText('3 ativos · 1 pausado')).toBeTruthy()
  expect(screen.getByText('340 moedas disponíveis')).toBeTruthy()
})

it('sem 2fa mostra so e-mail verificado', async ()=>{
  mudarConta({twoFactorEnabled: false})
  await abrir()
  expect(screen.getByText('E-mail verificado')).toBeTruthy()
})

it('botoes levam pras telas certas', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Editar perfil'}))
  expect(mockPush).toHaveBeenCalledWith('/perfil/editar')
  await fireEvent.press(screen.getByRole('button', {name: 'Segurança da conta, Senha, 2FA e sessões'}))
  expect(mockPush).toHaveBeenCalledWith('/perfil/seguranca')
  await fireEvent.press(screen.getByRole('button', {name: /^Meus anúncios, /}))
  expect(mockPush).toHaveBeenCalledWith('/anuncios')
  await fireEvent.press(screen.getByRole('button', {name: 'Meu impacto ESG, Ver dashboard e certificado'}))
  expect(mockPush).toHaveBeenCalledWith('/esg')
  await fireEvent.press(screen.getByRole('button', {name: 'Meus pedidos, Compras, vendas e entregas'}))
  expect(mockPush).toHaveBeenCalledWith('/pedidos')
  expect(screen.getByText('Compras, vendas e entregas')).toBeTruthy()
  expect(global.alert).not.toHaveBeenCalled()
})

it('sair pede confirmacao e cancelar nao sai (STY009)', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Sair da conta'}))
  expect(screen.getByText('Sair da conta?')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', {name: 'Cancelar'}))
  expect(mockReplace).not.toHaveBeenCalled()
  expect(await lerAccess()).toBe('access-mock-1')
})

it('confirmar sair apaga o token e vai pro login', async ()=>{
  await abrir()
  await fireEvent.press(screen.getByRole('button', {name: 'Sair da conta'}))
  await fireEvent.press(screen.getByRole('button', {name: 'Sair'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/login'))
  await waitFor(()=> expect(screen.queryByText('Sair da conta?')).toBeNull())
  expect(await lerAccess()).toBeNull()
})

it('sem internet mostra erro e tentar de novo', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
  await render(<SessaoProvider><Perfil/></SessaoProvider>)
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  globalThis.fetch = original
  await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
  expect(await screen.findByText('Usuário Teste')).toBeTruthy()
})

it('erro ao recarregar com o perfil na tela mostra um aviso', async ()=>{
  await abrir()
  expect(screen.queryByText('Não deu pra atualizar. Mostrando os últimos dados.')).toBeNull()
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('offline') }) as any
  await act(async ()=>{ await mockFoco.cb() })
  expect(await screen.findByText('Não deu pra atualizar. Mostrando os últimos dados.')).toBeTruthy()
  expect(screen.getByText('Usuário Teste')).toBeTruthy()
  globalThis.fetch = original
})

it('criterio sem nota nao quebra a barra', async ()=>{
  mudarConta({reputation: {average: 4.8, reviews: 23, deals: 31, criteria: [{key: 'communication'}]}})
  await abrir()
  const arvore = JSON.stringify(screen.toJSON())
  expect(arvore).toContain('"width":"0%"')
  expect(arvore).not.toContain('NaN')
})

it('sem /me/profile no backend monta o basico pelo /me e avisa o que falta', async ()=>{
  ligarPerfilCompleto(false)
  await abrir()
  expect(screen.getByText('teste@steely.dev · Usuário')).toBeTruthy()
  expect(screen.getAllByText('Ainda não disponível').length).toBeGreaterThan(0)
  expect(screen.getByText(/Nota, avaliações, bio, região e selos ESG ainda não vêm do servidor/)).toBeTruthy()
  expect(screen.queryByText('23 avaliações · 31 negociações')).toBeNull()
  expect(screen.queryByText('Reciclador')).toBeNull()
  expect(screen.queryByText(/Não deu pra carregar/)).toBeNull()
  expect(screen.getByText('Ver seus anúncios')).toBeTruthy()
})
