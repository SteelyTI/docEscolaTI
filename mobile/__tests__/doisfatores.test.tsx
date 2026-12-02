import { render, screen, fireEvent } from '@testing-library/react-native'
import DoisFatores from '../app/perfil/doisfatores'
import { ligarPerfilCompleto, resetarMock, CONTA_TESTE, CONTA_2FA } from '../src/mock'
import { salvarTokens } from '../src/secureStorage'
import { chamar } from '../src/api'

jest.mock('expo-router', ()=>{
  const React = require('react')
  return {
    useRouter: ()=> ({push: jest.fn(), replace: jest.fn(), back: jest.fn()}),
    router: {replace: jest.fn()},
    useFocusEffect: (cb: any)=> React.useEffect(()=>{ cb() }, []),
  }
})

beforeEach(async ()=>{
  resetarMock()
  ligarPerfilCompleto()
  await salvarTokens('access-mock-1', 'refresh-mock-1')
})

async function desligarAntes(){
  await chamar('/me/2fa/disable', {method: 'POST', body: JSON.stringify({password: CONTA_TESTE.password, code: CONTA_2FA.code})})
}

it('ativa o 2fa e mostra os codigos', async ()=>{
  await desligarAntes()
  await render(<DoisFatores/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Configurar verificação'}))
  expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Código de 6 números'), '123')
  await fireEvent.press(screen.getByRole('button', {name: 'Ativar verificação'}))
  expect(screen.getByText('O código tem 6 números.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Código de 6 números'), '999999')
  await fireEvent.press(screen.getByRole('button', {name: 'Ativar verificação'}))
  expect(await screen.findByText('Código inválido.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Código de 6 números'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Ativar verificação'}))
  expect(await screen.findByText('Verificação ativada')).toBeTruthy()
  expect(screen.getByRole('button', {name: 'Já guardei'})).toBeTruthy()
})

it('desligar pede senha e codigo', async ()=>{
  await render(<DoisFatores/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Desligar verificação'}))
  expect(screen.getByText('Informe sua senha atual.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Senha atual'), 'Errada@20266')
  await fireEvent.changeText(screen.getByLabelText('Código de 6 números'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Desligar verificação'}))
  expect(await screen.findByText('Senha atual incorreta.')).toBeTruthy()
})

it('desliga o 2fa', async ()=>{
  await render(<DoisFatores/>)
  await fireEvent.changeText(await screen.findByLabelText('Senha atual'), CONTA_TESTE.password)
  await fireEvent.changeText(screen.getByLabelText('Código de 6 números'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Desligar verificação'}))
  expect(await screen.findByText('Verificação desligada')).toBeTruthy()
})

it('sem conexao mostra tentar de novo e nao o configurar', async ()=>{
  const original = globalThis.fetch
  globalThis.fetch = jest.fn(async ()=>{ throw new Error('sem rede') }) as any
  await render(<DoisFatores/>)
  expect(await screen.findByText('Sem conexão. Confira a internet.')).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Configurar verificação'})).toBeNull()
  globalThis.fetch = original
  await fireEvent.press(screen.getByRole('button', {name: 'Tentar de novo'}))
  expect(await screen.findByRole('button', {name: 'Desligar verificação'}, {timeout: 3000})).toBeTruthy()
})

it('enable sem codes marca a verificacao como ativa', async ()=>{
  await desligarAntes()
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/me/2fa/enable')) return new Response('{}', {status: 200})
    return original(url, opcoes)
  }) as any
  await render(<DoisFatores/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Configurar verificação'}))
  await fireEvent.changeText(await screen.findByLabelText('Código de 6 números'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Ativar verificação'}))
  expect(await screen.findByText('Verificação ativada')).toBeTruthy()
  expect(screen.queryByRole('button', {name: 'Configurar verificação'})).toBeNull()
  expect(screen.getByRole('button', {name: 'Voltar pra segurança'})).toBeTruthy()
  globalThis.fetch = original
})

it('mostra o otpauth como QR e como texto', async ()=>{
  await desligarAntes()
  await render(<DoisFatores/>)
  await fireEvent.press(await screen.findByRole('button', {name: 'Configurar verificação'}))
  expect(await screen.findByLabelText('QR code pra ler no aplicativo autenticador')).toBeTruthy()
  expect(screen.getByText('otpauth://totp/Steely:teste?secret=JBSWY3DPEHPK3PXP&issuer=Steely')).toBeTruthy()
})

it('mostrar senha no desligar', async ()=>{
  await render(<DoisFatores/>)
  const campo = await screen.findByLabelText('Senha atual')
  expect(campo.props.secureTextEntry).toBe(true)
  await fireEvent.press(screen.getByRole('button', {name: 'Mostrar senha atual'}))
  expect(screen.getByLabelText('Senha atual').props.secureTextEntry).toBe(false)
})

it('sem a rota no backend mostra ainda nao disponivel em vez de erro', async ()=>{
  ligarPerfilCompleto(false)
  await render(<DoisFatores/>)
  expect(await screen.findByText('Ainda não disponível')).toBeTruthy()
  expect(screen.getByText('O servidor ainda não tem verificação em duas etapas. Quando tiver, ela aparece aqui.')).toBeTruthy()
  expect(screen.queryByText('Tentar de novo')).toBeNull()
})
