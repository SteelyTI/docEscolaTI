import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { ANA, BRUNO, CARLA, SESSAO_ANA, SESSAO_BRUNO, SESSAO_CARLA, chamar, pedidoEntregue } from '@/test/pedidos'
import { esperarSemViolacoes, logarComo, renderizarApp } from '@/test/utilidades'

const laudoCompleto = { relato: 'O ventilador não gira.', videoUrl: 'https://exemplo.com/video', serialNumberInformed: 'SN-123' }

describe('Garantia e disputas (EDTS-470)', () => {
  it('solicita a garantia com as três evidências e acompanha o andamento', async () => {
    const pedidoId = await pedidoEntregue()
    logarComo(ANA)
    const { usuario } = renderizarApp(`/pedidos/${pedidoId}/garantia`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Solicitar garantia' })).toBeInTheDocument()
    expect(await screen.findByText('7 dias')).toBeInTheDocument()
    await esperarSemViolacoes()

    await usuario.click(screen.getByRole('button', { name: 'Enviar solicitação' }))
    expect(screen.getByText('Informe o link do vídeo, começando com https://.')).toBeInTheDocument()
    expect(screen.getByText('Informe o número de série da peça.')).toBeInTheDocument()

    await usuario.type(screen.getByLabelText(/Descreva o problema/), 'Placa chegou com o ventilador travado.')
    await usuario.type(screen.getByLabelText(/Link do vídeo/), 'https://exemplo.com/video')
    await usuario.type(screen.getByLabelText(/Número de série da peça/), 'SN-123')
    await usuario.click(screen.getByRole('button', { name: 'Enviar solicitação' }))

    expect(await screen.findByText(/Pedido de garantia aberto/)).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: 'Acompanhar garantia' })).toBeInTheDocument()
    expect(await screen.findByText('Série SN-123')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Andamento do caso' })).toBeInTheDocument()
    // A decisão ainda não saiu: não existe segunda análise para pedir.
    expect(screen.queryByRole('button', { name: 'Pedir segunda análise' })).not.toBeInTheDocument()
    await esperarSemViolacoes()
  })

  it('não deixa abrir uma segunda disputa para o mesmo pedido', async () => {
    const pedidoId = await pedidoEntregue()
    await chamar('/disputas', SESSAO_ANA, 'POST', { orderId: pedidoId, descricao: 'O item veio diferente do anunciado.' })
    logarComo(ANA)
    renderizarApp(`/pedidos/${pedidoId}/disputa`)
    expect(await screen.findByText(/Já existe uma disputa aberta/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Abrir disputa' })).not.toBeInTheDocument()
  })

  it('exige relato, vídeo e número de série em uma nova evidência', async () => {
    const pedidoId = await pedidoEntregue()
    const disputa = await chamar('/disputas', SESSAO_ANA, 'POST', { orderId: pedidoId, descricao: 'O item veio diferente do anunciado.' })
    logarComo(ANA)
    const { usuario } = renderizarApp(`/disputas/${disputa.id as string}`)
    await usuario.click(await screen.findByRole('button', { name: 'Enviar evidência' }))
    const formulario = screen.getByRole('form', { name: 'Nova evidência' })
    await usuario.type(within(formulario).getByLabelText(/Relato/), 'Só o relato.')
    await usuario.click(within(formulario).getByRole('button', { name: 'Enviar evidência' }))
    expect(within(formulario).getByText('Informe o link do vídeo.')).toBeInTheDocument()
    expect(within(formulario).getByText('Informe o número de série.')).toBeInTheDocument()
  })

  it('o reembolso só sai com dois moderadores e depois permite a segunda análise', async () => {
    const pedidoId = await pedidoEntregue()
    const disputa = await chamar('/garantia/solicitacoes', SESSAO_ANA, 'POST', { orderId: pedidoId, descricao: 'O item veio com defeito grave.' })
    const disputaId = disputa.id as string

    logarComo(BRUNO)
    const primeira = renderizarApp('/moderacao')
    await primeira.usuario.click(await screen.findByRole('button', { name: 'Decidir' }))
    let dialogo = await screen.findByRole('dialog', { name: 'Decisão da mesa' })
    await primeira.usuario.type(await within(dialogo).findByLabelText(/Motivo/), 'Laudo confirma o defeito relatado.')
    await primeira.usuario.click(within(dialogo).getByRole('button', { name: 'Registrar decisão' }))
    expect(await screen.findByText('Primeira aprovação registrada. Falta um segundo moderador.')).toBeInTheDocument()
    // Quem aprovou primeiro não aprova de novo.
    await primeira.usuario.click(await screen.findByRole('button', { name: 'Revisar e aprovar' }))
    expect(await screen.findByText(/A segunda precisa ser de outro moderador/)).toBeInTheDocument()
    primeira.unmount()

    logarComo(CARLA)
    const segunda = renderizarApp('/moderacao')
    await segunda.usuario.click(await screen.findByRole('button', { name: 'Revisar e aprovar' }))
    dialogo = await screen.findByRole('dialog', { name: 'Segunda aprovação' })
    await segunda.usuario.type(await within(dialogo).findByLabelText(/Motivo/), 'Concordo com a primeira análise.')
    await segunda.usuario.click(within(dialogo).getByRole('button', { name: 'Aprovar decisão' }))
    expect(await screen.findByText('Decisão finalizada.')).toBeInTheDocument()
    segunda.unmount()

    logarComo(ANA)
    const comprador = renderizarApp(`/disputas/${disputaId}`)
    expect(await screen.findByText(/Resultado: Laudo confirma o defeito relatado/)).toBeInTheDocument()
    await comprador.usuario.click(screen.getByRole('button', { name: 'Pedir segunda análise' }))
    expect(await screen.findByText('Pedido de segunda análise enviado.')).toBeInTheDocument()
    expect(await screen.findByText('Em análise técnica')).toBeInTheDocument()
  })

  it('quem não modera não vê a fila de moderação', async () => {
    logarComo(ANA)
    renderizarApp('/moderacao')
    expect(await screen.findByText('Esta área é só para a equipe de moderação.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Decidir' })).not.toBeInTheDocument()
  })

  it('o banimento definitivo pede a segunda aprovação pelo código da denúncia', async () => {
    logarComo(ANA)
    const denuncia = await chamar('/denuncias', SESSAO_ANA, 'POST', { reportedUserId: 'usr_x', reason: 'GOLPE', description: 'Pediu pagamento fora da plataforma.' })
    const id = denuncia.id as string

    logarComo(BRUNO)
    const { usuario, unmount } = renderizarApp('/moderacao')
    await usuario.click(await screen.findByRole('button', { name: /Denúncias \(1\)/ }))
    await usuario.click(screen.getByRole('button', { name: 'Analisar' }))
    const dialogo = await screen.findByRole('dialog', { name: 'Analisar denúncia' })
    await usuario.selectOptions(within(dialogo).getByLabelText(/Sanção/), 'PERMANENT_BAN')
    await usuario.type(within(dialogo).getByLabelText(/Parecer/), 'Golpe comprovado pelas conversas.')
    await usuario.click(within(dialogo).getByRole('button', { name: 'Confirmar decisão' }))
    expect(await screen.findByText(new RegExp(`aguardando a segunda aprovação.*${id}`))).toBeInTheDocument()
    unmount()

    logarComo(CARLA)
    const segunda = renderizarApp('/moderacao')
    await segunda.usuario.click(await screen.findByRole('button', { name: /Denúncias/ }))
    await segunda.usuario.click(screen.getByText('Segunda aprovação de banimento'))
    await segunda.usuario.type(screen.getByLabelText(/Código da denúncia/), id)
    await segunda.usuario.type(screen.getByLabelText(/Motivo da aprovação/), 'Confirmo o banimento definitivo.')
    await segunda.usuario.click(screen.getByRole('button', { name: 'Aprovar banimento' }))
    expect(await screen.findByText('Banimento definitivo aplicado.')).toBeInTheDocument()
  })

  it('rejeita pela API o que o backend também rejeita', async () => {
    const pedidoId = await pedidoEntregue()
    const disputa = await chamar('/disputas', SESSAO_ANA, 'POST', { orderId: pedidoId, descricao: 'O item veio diferente do anunciado.' })
    const semVideo = await chamar(`/disputas/${disputa.id as string}/laudos`, SESSAO_ANA, 'POST', { ...laudoCompleto, videoUrl: '' })
    expect(semVideo.code).toBe('EVIDENCE_INCOMPLETE')
    const cedo = await chamar(`/disputas/${disputa.id as string}/escalonar`, SESSAO_BRUNO, 'POST')
    expect(cedo.code).toBe('ESCALATION_NOT_ALLOWED')
    logarComo(CARLA)
    const fila = await chamar('/arbitragem/fila', SESSAO_CARLA, 'GET')
    expect(fila).toHaveLength(1)
  })
})
