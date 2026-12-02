import { Link } from 'react-router'
import { ChevronRight, Coins, Handshake, Heart, Leaf, MapPin, Package, Pencil, Recycle, Scale, ShieldCheck, Star, Tag } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSessao } from '@/api/auth'
import { useCarteira, usePedidos } from '@/api/negocios'
import { useEnderecoDoPerfil, useImpactoEsgResumo, useMeusAnunciosResumo } from '@/api/perfil'
import { useUsuarioDoToken } from '@/api/servidor'
import { mensagemDeErro } from '@/api/erros'
import { cn } from '@/lib/cn'
import { numeroInteiro, quilos } from '@/lib/formatar'
import { disponivel, telaDisponivel } from '@/lib/recursos'
import { MetaPagina } from '@/components/MetaPagina'
import { Button } from '@/components/ui/Button'
import { CaixaInfo, Cartao, IconeEmCaixa, LinhaMenu, ListaCartao } from '@/components/ui/Exibicao'
import { Avatar } from '@/components/ui/Marca'
import { Carregando } from '@/components/ui/Spinner'

/** Texto de um número que ainda está sendo buscado ("…") ou que a API não conseguiu dar ("—"). */
function valorDe<T>(consulta: { isSuccess: boolean; isError: boolean; data?: T }, formatar: (dado: T) => string): string {
  if (consulta.isSuccess && consulta.data !== undefined) return formatar(consulta.data)
  return consulta.isError ? '—' : '…'
}

type Destaque = { rotulo: string; valor: string; detalhe: string; icone: ReactNode; tom: 'brand' | 'esg' }

/**
 * Perfil com o que o servidor informa hoje, na mesma tela do protótipo (052). Cada número vem de uma
 * rota real: moedas (GET /wallet), negociações concluídas (GET /orders), impacto (GET /esg/me), anúncios
 * (GET /offers/me) e bairro (GET /me/address). Reputação, avaliações e selos ainda não têm rota: aparecem
 * como indisponíveis, sem números inventados.
 */
export function PerfilReal() {
  const { data: usuario } = useSessao()
  const eu = useUsuarioDoToken()
  const carteira = useCarteira()
  const pedidos = usePedidos()
  const impacto = useImpactoEsgResumo()
  const anuncios = useMeusAnunciosResumo()
  const endereco = useEnderecoDoPerfil()

  if (eu.isPending) return <Carregando texto="Carregando seu perfil…" />

  const moedas = valorDe(carteira, (c) => numeroInteiro(c.coins.available))
  const concluidas = valorDe(pedidos, (p) => numeroInteiro(p.data.filter((o) => o.status === 'COMPLETED').length))
  const kg = valorDe(impacto, (i) => quilos(i.totalKg))
  const destaques: Destaque[] = [
    { rotulo: 'Reputação', valor: '—', detalhe: 'ainda não disponível', icone: <Star className="size-4" />, tom: 'brand' },
    { rotulo: 'Negociações', valor: concluidas, detalhe: 'concluídas', icone: <Handshake className="size-4" />, tom: 'brand' },
    { rotulo: 'Moedas', valor: moedas, detalhe: 'disponíveis', icone: <Coins className="size-4" />, tom: 'brand' },
    { rotulo: 'Impacto ESG', valor: kg, detalhe: 'de resíduo evitado', icone: <Leaf className="size-4" />, tom: 'esg' },
  ]
  const textoAnuncios = anuncios.data
    ? `${anuncios.data.ativos} ativos · ${anuncios.data.pausados} pausado${anuncios.data.pausados === 1 ? '' : 's'}`
    : undefined

  return (
    <div className="flex flex-col gap-6">
      <MetaPagina titulo="Meu perfil" privada />
      <h1 className="font-title text-24 font-bold">Perfil</h1>
      {eu.isError && (
        <CaixaInfo tom="danger" role="alert">
          <div className="flex flex-col items-start gap-2 text-fg">
            {mensagemDeErro(eu.error, 'Não foi possível carregar seu perfil.')}
            <Button variant="secondary" size="sm" onClick={() => eu.refetch()}>
              Tentar de novo
            </Button>
          </div>
        </CaixaInfo>
      )}

      <Cartao className="flex flex-col gap-6 p-5 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <section aria-label="Resumo do perfil" className="flex items-center gap-4">
            <Avatar url={usuario?.avatarUrl} nome={usuario?.displayName ?? ''} tamanho="lg" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-title text-20 font-bold">{usuario?.displayName}</p>
              {eu.data?.email && <p className="text-13 text-muted wrap-anywhere">{eu.data.email}</p>}
              {endereco.isSuccess && (
                <p className="flex items-center gap-1.5 text-13 text-muted">
                  <MapPin aria-hidden="true" className="size-3.5 text-icon" />
                  {endereco.data ? `${endereco.data.neighborhood ? `${endereco.data.neighborhood}, ` : ''}${endereco.data.city} · ${endereco.data.state}` : 'Região não informada'}
                </p>
              )}
            </div>
          </section>
          {disponivel('perfil') && (
            <Button asChild variant="secondary" size="sm" className="self-start md:self-center">
              <Link to="/perfil/editar">
                <Pencil aria-hidden="true" className="size-4" />
                Editar perfil
              </Link>
            </Button>
          )}
        </div>

        <ul aria-label="Resumo em números" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {destaques.map((d) => (
            <li key={d.rotulo} className="flex flex-col gap-1.5 rounded-md border border-line bg-app p-4">
              <span className="flex items-center gap-2 text-11 font-medium text-muted">
                <IconeEmCaixa tom={d.tom} className="size-7 rounded-sm">
                  {d.icone}
                </IconeEmCaixa>
                {d.rotulo}
              </span>
              <span className={cn('font-title text-20 font-bold', d.tom === 'esg' ? 'text-esg' : 'text-fg')}>{d.valor}</span>
              <span className="text-11 font-medium text-muted">{d.detalhe}</span>
            </li>
          ))}
        </ul>
      </Cartao>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          <h2 className="font-title text-18 font-bold">Avaliações</h2>
          <Cartao className="p-4">
            <p className="text-14 text-muted">As avaliações de outras pessoas ainda não estão disponíveis no servidor.</p>
          </Cartao>
        </div>

        <div className="flex flex-col gap-4">
          <h2 className="font-title text-18 font-bold">Atalhos</h2>
          <ListaCartao rotulo="Atalhos da conta">
            <li>
              <LinhaMenu to="/anuncios" icon={<Tag className="size-4" />} titulo="Meus anúncios" subtitulo={textoAnuncios} />
            </li>
            <li>
              <LinhaMenu to="/favoritos" icon={<Heart className="size-4" />} titulo="Favoritos" />
            </li>
            <li>
              <LinhaMenu
                to="/carteira"
                icon={<Coins className="size-4" />}
                titulo="Carteira"
                subtitulo={carteira.data ? `${numeroInteiro(carteira.data.coins.available)} moedas disponíveis` : undefined}
              />
            </li>
            <li>
              <LinhaMenu to="/propostas" icon={<Handshake className="size-4" />} titulo="Propostas" />
            </li>
            {telaDisponivel('/impacto-esg') && (
              <li>
                <LinhaMenu to="/impacto-esg" tom="esg" icon={<Leaf className="size-4" />} titulo="Meu impacto ESG" subtitulo="Ver dashboard e certificado" />
              </li>
            )}
            {telaDisponivel('/ecopontos') && (
              <li>
                <LinhaMenu to="/ecopontos" tom="esg" icon={<Recycle className="size-4" />} titulo="Ecopontos" subtitulo="Descarte certificado perto de você" />
              </li>
            )}
            <li>
              <LinhaMenu to="/pedidos" icon={<Package className="size-4" />} titulo="Meus pedidos" subtitulo="Garantia, cancelamento e avaliação" />
            </li>
            <li>
              <LinhaMenu to="/disputas" icon={<Scale className="size-4" />} titulo="Disputas e denúncias" subtitulo="Acompanhe seus casos" />
            </li>
            {disponivel('seguranca') && (
              <li>
                <LinhaMenu to="/seguranca" icon={<ShieldCheck className="size-4" />} titulo="Segurança da conta" subtitulo="Senha, 2FA e sessões" />
              </li>
            )}
          </ListaCartao>
        </div>
      </div>

      {disponivel('excluirConta') && (
        <Link to="/conta/excluir" className="flex min-h-11 items-center justify-between rounded-sm text-13 font-semibold text-danger hover:underline">
          Solicitar exclusão da conta
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      )}
    </div>
  )
}
