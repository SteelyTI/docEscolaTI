import * as ImagePicker from 'expo-image-picker'
import { validarVideo, escolherVideo } from '../src/video'

jest.mock('expo-image-picker', ()=> ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}))

jest.mock('expo-file-system', ()=> ({
  File: function(){ return {size: 0} },
}))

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
