# Hallmark no TSRS

Origem: https://github.com/Nutlope/hallmark (v2.0.0, commit 04977e1), licença MIT, copyright do autor no arquivo LICENSE.

- As instruções funcionam com qualquer modelo do TSRS (o modelo carrega a skill quando a tarefa pede uma página ou um site).
- Os scripts (`skills/hallmark/scripts/sloplint.mjs`, `theme.mjs`) precisam rodar comandos: só funcionam quando a conversa usa Claude Code ou Codex com acesso "full".
- O verificador completo (`--render`) também precisa do pacote `puppeteer-core` e do Chrome; sem eles roda só a verificação estática.
- Alteração local: a descrição da skill ganhou uma frase dizendo que, no TSRS, ela vale só para sites e páginas web, nunca para vídeos e anúncios renderizados em MP4.
