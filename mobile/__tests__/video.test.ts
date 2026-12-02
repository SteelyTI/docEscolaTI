import * as ImagePicker from 'expo-image-picker'
import { validarVideo, escolherVideo, enviarVideo, esquecerEnvios, corpoDoVideo } from '../src/video'

jest.mock('expo-image-picker', ()=> ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}))

jest.mock('expo-file-system', ()=> ({
  File: function(uri: string){ return {uri: uri, size: 0} },
}))

class FormDataDoApp {
  partes: any[] = []
  append(nome: string, valor: any){
    this.partes.push({nome: nome, valor: valor})
  }
  get(nome: string){
    const p = this.partes.find(x => x.nome == nome)
    return p ? p.valor : null
  }
  getParts(){
    return this.partes.map(p => typeof p.valor == 'string' ? {fieldName: p.nome, string: p.valor} : {fieldName: p.nome, ...p.valor})
  }
}

const MB = 1024 * 1024
const permissao = ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock
const galeria = ImagePicker.launchImageLibraryAsync as jest.Mock

beforeEach(()=>{
  permissao.mockReset()
  galeria.mockReset()
  permissao.mockResolvedValue({granted: true, canAskAgain: true})
})

it('recusa video sem tamanho conhecido', ()=>{
  expect(validarVideo({type: 'video', duration: 20000})).toBe('Não deu para conferir o tamanho do vídeo. Tente outro vídeo.')
  expect(validarVideo({type: 'video', fileSize: 0, duration: 20000})).toBe('Não deu para conferir o tamanho do vídeo. Tente outro vídeo.')
  expect(validarVideo({type: 'video', fileSize: 5 * MB, duration: 20000})).toBe('')
})

it('video da galeria sem tamanho e sem arquivo legivel vira erro de validacao', async ()=>{
  galeria.mockResolvedValue({canceled: false, assets: [{uri: 'file://x.mp4', type: 'video', duration: 10000}]})
  const r = await escolherVideo()
  expect(r.tipo).toBe('VALIDACAO')
  expect(r.video).toBeUndefined()
})

it('permissao negada e diferente de falha ao pedir', async ()=>{
  permissao.mockResolvedValue({granted: false, canAskAgain: false})
  const negada = await escolherVideo()
  expect(negada.tipo).toBe('PERMISSAO')
  expect(negada.podePedirDeNovo).toBe(false)
  permissao.mockRejectedValue(new Error('modulo nativo ausente'))
  const falha = await escolherVideo()
  expect(falha.tipo).toBe('FALHA')
  expect(falha.erro).toContain('modulo nativo ausente')
  expect(galeria).not.toHaveBeenCalled()
})

it('falha ao abrir a galeria nao vira pedido de permissao', async ()=>{
  galeria.mockRejectedValue(new Error('galeria travou'))
  const r = await escolherVideo()
  expect(r.tipo).toBe('FALHA')
  expect(r.erro).toContain('galeria travou')
})

describe('envio do video', ()=>{
  const arquivo = {uri: 'file://defeito.mp4', bytes: 5 * MB, duracaoMs: 18000, tipo: 'video/mp4'}

  const FormDataOriginal = globalThis.FormData

  beforeEach(()=>{
    esquecerEnvios()
    globalThis.FormData = FormDataDoApp as any
  })

  afterEach(()=>{
    jest.restoreAllMocks()
    globalThis.FormData = FormDataOriginal
  })

  it('sobe em multipart para /media e devolve a url do bucket de disputas', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch')
    const enviado = await enviarVideo(arquivo)
    expect(enviado.url).toMatch(/^https:\/\/.*disputes-laudos\/.*\.mp4$/)
    expect(enviado.mediaId).toBeTruthy()
    const chamada: any = espiao.mock.calls.find((c: any)=> String(c[0]).endsWith('/media'))
    expect(chamada[1].method).toBe('POST')
    expect(chamada[1].headers['Content-Type']).toBeUndefined()
    const partes = chamada[1].body.getParts()
    expect(partes).toEqual(expect.arrayContaining([
      expect.objectContaining({string: 'DISPUTE_EVIDENCE'}),
      expect.objectContaining({uri: 'file://defeito.mp4'}),
    ]))
    expect(corpoDoVideo(arquivo, enviado)).toEqual({kind: 'VIDEO', mediaId: enviado.mediaId, url: enviado.url, sizeBytes: 5 * MB, durationMs: 18000})
  })

  it('nao sobe o mesmo video duas vezes', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch')
    const a = await enviarVideo(arquivo)
    const b = await enviarVideo(arquivo)
    expect(b).toEqual(a)
    expect(espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/media')).length).toBe(1)
  })

  it('tenta de novo quando a rede cai uma vez', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Network request failed'))
    const enviado = await enviarVideo(arquivo)
    expect(enviado.url).toMatch(/disputes-laudos/)
    expect(espiao.mock.calls.filter((c: any)=> String(c[0]).endsWith('/media')).length).toBe(2)
  })

  it('sem rede nas duas tentativas avisa sem travar', async ()=>{
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'))
    await expect(enviarVideo(arquivo)).rejects.toThrow('Sem internet para enviar o vídeo. Confira a conexão e tente de novo.')
  })

  it('erro que nao e de rede nao vira aviso de sem internet', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('cofre do aparelho travou'))
    await expect(enviarVideo(arquivo)).rejects.toThrow('cofre do aparelho travou')
    expect(espiao).toHaveBeenCalledTimes(1)
  })

  it('servidor recusando por tamanho vira a mensagem de 50 MB', async ()=>{
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({code: 'EVIDENCE_TOO_LARGE', detail: 'grande'}), {status: 413}))
    await expect(enviarVideo(arquivo)).rejects.toThrow('O vídeo passa de 50 MB. Escolha um menor.')
  })

  it('resposta sem url nao e aceita', async ()=>{
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({mediaId: 'm9'}), {status: 201}))
    await expect(enviarVideo(arquivo)).rejects.toThrow('O servidor não devolveu o endereço do vídeo. Tente de novo.')
  })

  it('video acima de 50 MB nem tenta subir', async ()=>{
    const espiao = jest.spyOn(globalThis, 'fetch')
    await expect(enviarVideo({...arquivo, bytes: 60 * MB})).rejects.toThrow('O vídeo passa de 50 MB. Escolha um menor.')
    expect(espiao).not.toHaveBeenCalled()
  })
})

it('aceita so os formatos da ADR-11 e o MOV do iPhone', ()=>{
  const base = {type: 'video', fileSize: 1024, duration: 5000}
  expect(validarVideo({...base, mimeType: 'video/mp4'})).toBe('')
  expect(validarVideo({...base, mimeType: 'video/webm'})).toBe('')
  expect(validarVideo({...base, mimeType: 'video/quicktime'})).toBe('')
  expect(validarVideo({...base, mimeType: 'video/3gpp'})).toBe('Use um vídeo MP4, WebM ou MOV.')
  expect(validarVideo({...base, mimeType: 'video/x-matroska'})).toBe('Use um vídeo MP4, WebM ou MOV.')
})
