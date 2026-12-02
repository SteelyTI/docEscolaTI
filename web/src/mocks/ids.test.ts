import { describe, expect, it } from 'vitest'
import { db, reiniciarDb } from './db'
import { idDoEmail } from './ids'

async function cadastrar(email: string) {
  const resposta = await fetch('http://localhost/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': 'teste' },
    body: JSON.stringify({ fullName: 'Pessoa de Teste', email, cpf: '86288366757', birthDate: '1995-01-01', password: 'Senha@2026' }),
  })
  expect(resposta.status).toBe(201)
  return db.usuarios.at(-1)?.id
}

describe('Id de quem se cadastra no login simulado', () => {
  it('tem formato de UUID, ignora maiúsculas e muda com o e-mail', async () => {
    const id = await idDoEmail('teste@exemplo.com')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(await idDoEmail('  Teste@Exemplo.com ')).toBe(id)
    expect(await idDoEmail('outra@exemplo.com')).not.toBe(id)
  })

  it('recadastrar o mesmo e-mail depois de perder a conta simulada repete o id', async () => {
    const primeiro = await cadastrar('teste@exemplo.com')
    reiniciarDb()
    const segundo = await cadastrar('teste@exemplo.com')

    expect(segundo).toBe(primeiro)
    expect(segundo).toBe(await idDoEmail('teste@exemplo.com'))
  })
})
