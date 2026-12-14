# Manager UI não incluída

Esta pasta era um submódulo do repositório upstream
(`evolution-foundation/evolution-manager-v2`), que **não está incluído** nesta distribuição.

O `docker-compose.dev.yaml` referencia `./evolution-manager-v2` como contexto de build — para
usar o manager em desenvolvimento, clone o repositório original dentro desta pasta:

```bash
git clone https://github.com/evolution-foundation/evolution-manager-v2.git .
```

A API funciona sem o manager: a imagem publicada serve os endpoints REST normalmente, apenas a
interface web do manager fica indisponível.
