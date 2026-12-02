import { describe, expect, it } from 'vitest'
import { contaEspelho, db } from './db'
import { deveSimular } from './browser'

const token = (corpo: object) => `x.${btoa(JSON.stringify(corpo)).replace(/=+$/, '')}.y`

describe('Conta espelho do login real (modo híbrido)', () => {
  it('cria uma conta vazia com o id do token e não duplica', () => {
    const real = token({ sub: '9b2f0c7e-0000-4000-8000-000000000001', email: 'teste@exemplo.com', session_id: 'ses-real' })

    const primeira = contaEspelho(real)
    const segunda = contaEspelho(real)

    expect(primeira?.usuario.id).toBe('9b2f0c7e-0000-4000-8000-000000000001')
    expect(segunda?.usuario).toBe(primeira?.usuario)
    expect(primeira?.usuario.coins).toBe(0)
    expect(db.usuarios.filter((u) => u.email === 'teste@exemplo.com')).toHaveLength(1)
  })

  it('ignora token simulado ou malformado', () => {
    expect(contaEspelho(token({ sub: 'x', email: 'a@exemplo.com', sid: 'ses_1' }))).toBeNull()
    expect(contaEspelho('mock.ses_1')).toBeNull()
    expect(contaEspelho('qualquer coisa')).toBeNull()
  })

  it('sem o modo parcial, o login continua simulado', () => {
    expect(deveSimular('/api/v1/auth/login')).toBe(true)
  })
})
