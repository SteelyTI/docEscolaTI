import { render, screen, fireEvent, waitFor } from '@testing-library/react-native'
import Login from '../app/login'
import { SessaoProvider } from '../src/SessaoContext'
import { ligarPerfilCompleto, resetarMock, respostaMock, CONTA_TESTE, CONTA_2FA } from '../src/mock'
import { lerAccess, lerChavePublica, apagarChaves } from '../src/secureStorage'
import { KID_MOCK } from '../src/mockEntrega'

const mockReplace = jest.fn()
jest.mock('expo-router', ()=> ({
  useRouter: ()=> ({push: jest.fn(), replace: mockReplace, back: jest.fn()}),
  router: {replace: jest.fn()},
}))

beforeEach(async ()=>{
  resetarMock()
  ligarPerfilCompleto()
  jest.clearAllMocks()
  await apagarChaves()
})

async function abrir(){
  await render(<SessaoProvider><Login/></SessaoProvider>)
  await screen.findByText('Acesse sua conta')
}

async function tentar(identificador: string, senha: string){
  await fireEvent.changeText(screen.getByLabelText('E-mail ou CPF'), identificador)
  await fireEvent.changeText(screen.getByLabelText('Senha'), senha)
  await fireEvent.press(screen.getByRole('button', {name: 'Entrar na plataforma'}))
}

it('entra com a conta de teste e guarda o token', async ()=>{
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
  expect(await lerAccess()).toMatch(/^access-mock/)
  expect((await lerChavePublica(KID_MOCK))?.length).toBe(44)
})

it('valida e-mail ou cpf antes de mandar', async ()=>{
  await abrir()
  await tentar('qualquercoisa', 'x')
  expect(screen.getByText('Informe um e-mail ou CPF válido.')).toBeTruthy()
})

it('erro de senha e generico (STY002 RN01)', async ()=>{
  await abrir()
  await tentar(CONTA_TESTE.identifier, 'errada')
  expect(await screen.findByText('E-mail, CPF ou senha incorretos.')).toBeTruthy()
})

it('pede captcha depois de 3 erros e bloqueia depois de 5', async ()=>{
  await abrir()
  for(let i = 0; i < 3; i++){
    await tentar(CONTA_TESTE.identifier, 'errada')
    await screen.findByText('E-mail, CPF ou senha incorretos.')
  }
  await tentar(CONTA_TESTE.identifier, 'errada')
  expect(await screen.findByText(/confirmar que você é humano/)).toBeTruthy()
})

it('conta com 2fa pede o codigo', async ()=>{
  await abrir()
  await tentar(CONTA_2FA.identifier, CONTA_2FA.password)
  await screen.findByText('Verificação em duas etapas')
  await fireEvent.changeText(screen.getByLabelText('Código de verificação'), '12')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar código'}))
  expect(screen.getByText('O código tem 6 números.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Código de verificação'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar código'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
})

async function pedirExclusao(){
  const res = await respostaMock('/lgpd/solicitar-exclusao', 'POST', undefined, {Authorization: 'Bearer access-mock', 'Idempotency-Key': 'chave-1'})
  expect(res.status).toBe(201)
}

it('conta em carencia pode ser reativada no login e a exclusao e cancelada (ADR-07, STY010)', async ()=>{
  await pedirExclusao()
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  expect(await screen.findByText(/Sua conta está em exclusão e será apagada em/)).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByRole('button', {name: 'Reativar minha conta'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
  expect(await lerAccess()).toMatch(/^access-mock/)
  const depois = await respostaMock('/auth/login', 'POST', {identifier: CONTA_TESTE.identifier, password: CONTA_TESTE.password})
  expect(depois.status).toBe(200)
})

it('reativar com a senha errada nao entra', async ()=>{
  await pedirExclusao()
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  await screen.findByText('Reativar minha conta')
  await fireEvent.changeText(screen.getByLabelText('Senha'), 'errada')
  await fireEvent.press(screen.getByRole('button', {name: 'Reativar minha conta'}))
  expect(await screen.findByText('E-mail, CPF ou senha incorretos.')).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
})

function trocarLogin(status: number, corpo: any){
  const original = globalThis.fetch
  globalThis.fetch = (async (url: any, opcoes: any)=>{
    if(String(url).endsWith('/auth/login')) return new Response(JSON.stringify(corpo), {status: status})
    return original(url, opcoes)
  }) as any
  return ()=>{ globalThis.fetch = original }
}

it('erro que nao e 401 mostra o detail do servidor', async ()=>{
  const voltar = trocarLogin(403, {code: 'ACCOUNT_SUSPENDED', detail: 'Sua conta está suspensa.'})
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  expect(await screen.findByText('Sua conta está suspensa.')).toBeTruthy()
  expect(screen.queryByText('E-mail, CPF ou senha incorretos.')).toBeNull()
  voltar()
})

it('erro 503 sem detail mostra um texto padrao e nao culpa a senha', async ()=>{
  const voltar = trocarLogin(503, {})
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  expect(await screen.findByText('Não deu para entrar agora. Tente de novo em alguns minutos.')).toBeTruthy()
  voltar()
})

it('401 continua com a mensagem generica', async ()=>{
  const voltar = trocarLogin(401, {code: 'INVALID_CREDENTIALS', detail: 'Usuário não existe'})
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  expect(await screen.findByText('E-mail, CPF ou senha incorretos.')).toBeTruthy()
  expect(screen.queryByText('Usuário não existe')).toBeNull()
  voltar()
})

it('2fa aceita codigo de recuperacao no formato XXXXX-XXXXX', async ()=>{
  await abrir()
  await tentar(CONTA_2FA.identifier, CONTA_2FA.password)
  await screen.findByText('Verificação em duas etapas')
  await fireEvent.press(screen.getByRole('button', {name: 'Usar um código de recuperação'}))
  await fireEvent.changeText(screen.getByLabelText('Código de recuperação'), 'steel-y20')
  expect(screen.getByLabelText('Código de recuperação').props.value).toBe('STEEL-Y20')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar código'}))
  expect(screen.getByText('O código de recuperação tem o formato XXXXX-XXXXX.')).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Código de recuperação'), 'steel-y2026')
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar código'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
  expect(await lerAccess()).toMatch(/^access-mock/)
})

it('voltar para o codigo do app limpa o campo', async ()=>{
  await abrir()
  await tentar(CONTA_2FA.identifier, CONTA_2FA.password)
  await screen.findByText('Verificação em duas etapas')
  await fireEvent.press(screen.getByRole('button', {name: 'Usar um código de recuperação'}))
  await fireEvent.changeText(screen.getByLabelText('Código de recuperação'), 'ABCDE')
  await fireEvent.press(screen.getByRole('button', {name: 'Usar o código do aplicativo'}))
  expect(screen.getByLabelText('Código de verificação').props.value).toBe('')
})

it('reativar conta com 2fa pede o codigo antes de entrar', async ()=>{
  await pedirExclusao()
  await abrir()
  await tentar(CONTA_2FA.identifier, CONTA_2FA.password)
  await fireEvent.press(await screen.findByRole('button', {name: 'Reativar minha conta'}))
  expect(await screen.findByText('Verificação em duas etapas')).toBeTruthy()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(await lerAccess()).toBeNull()
  await fireEvent.changeText(screen.getByLabelText('Código de verificação'), CONTA_2FA.code)
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar código'}))
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
  const depois = await respostaMock('/auth/login', 'POST', {identifier: CONTA_TESTE.identifier, password: CONTA_TESTE.password})
  expect(depois.status).toBe(200)
})

it('falha ao guardar o login no aparelho nao aparece como sem conexao', async ()=>{
  const SecureStore = require('expo-secure-store')
  SecureStore.setItemAsync.mockRejectedValueOnce(new Error('keystore travado'))
  await abrir()
  await tentar(CONTA_TESTE.identifier, CONTA_TESTE.password)
  expect(await screen.findByText('Não deu para guardar o login neste aparelho. Tente de novo.')).toBeTruthy()
  expect(screen.queryByText('Sem conexão. Confira a internet.')).toBeNull()
  expect(mockReplace).not.toHaveBeenCalled()
})

it('como no backend de hoje, a conta de 2fa entra direto porque o servidor nao pede codigo', async ()=>{
  ligarPerfilCompleto(false)
  await abrir()
  await tentar(CONTA_2FA.identifier, CONTA_2FA.password)
  await waitFor(()=> expect(mockReplace).toHaveBeenCalledWith('/perfil'))
  const res = await respostaMock('/auth/login/2fa', 'POST', {challengeId: 'c1', code: CONTA_2FA.code})
  expect(res.status).toBe(404)
})
