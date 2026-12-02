## O que muda

<!-- Uma ou duas frases. Ex.: Adiciona a tela 007 Meus Anúncios. -->

**Tarefa no Jira:** EDTS-

## Tipo

- [ ] Tela / protótipo
- [ ] Documentação
- [ ] Código
- [ ] Ferramentas / configuração

## Como conferir

<!-- O que a pessoa revisora deve abrir ou rodar. Para telas, cole o PNG aqui. -->

## Checklist

- [ ] O branch segue `tipo/EDTS-123-descricao` e os commits seguem `tipo(área): mensagem (EDTS-123)`
- [ ] Rodei `python3 ferramentas/verificar_links.py` e deu "N de N links relativos OK" (nenhum ❌)
- [ ] **Telas:** rodei `verificar_telas.py` e `conferir_telas.py` e as duas estão ✅
- [ ] **Telas:** subi o HTML e o PNG, e a tela já está no Figma na posição do guia
- [ ] **Mobile:** rodei `npx tsc --noEmit` e `npm test` em `mobile/` (o workflow `mobile.yml` roda os dois no PR)
- [ ] Não há senhas, chaves, `.env` nem dados pessoais reais
