# daylater

Rode qualquer app Node.js como se fosse outra data, sem mexer no código nem no relógio do computador.

[![CI](https://github.com/marden-melo/daylater/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/daylater/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/daylater)](https://www.npmjs.com/package/daylater)

[English](https://github.com/marden-melo/daylater/blob/main/README.md)

O que o seu app faz quando o período de teste acaba? Quando a assinatura renova, o token vence ou é 29 de fevereiro? Para descobrir, muita gente edita o banco, muda o código por um minuto ou mexe no relógio do computador inteiro. Ou descobre no dia, junto com todo mundo.

```sh
npx daylater +31d pnpm dev
```

```
daylater: the app sees Sat 2027-01-23 16:51:50 GMT-3. It is really Wed 2026-12-23 16:51:50 GMT-3.
```

O seu servidor de desenvolvimento agora está 31 dias à frente, e o tempo segue correndo a partir dali.

## Qual data

Escreva primeiro a data e depois o comando de sempre:

| Data                                | O app começa em                                  |
| ----------------------------------- | ------------------------------------------------ |
| `+31d` `-2w` `+1mo` `+1y6mo` `+12h` | Esse tempo a partir de agora: `s min h d w mo y` |
| `2027-02-28`                        | Esse dia às 00:00, no seu fuso horário           |
| `2027-02-28T23:59`                  | Esse horário. `Z` ou `-03:00` para outro fuso    |
| `23:59:50`                          | Hoje, nesse horário                              |
| `now`                               | A data real, para [pular](#jump) depois          |

- Um mês depois de 31 de janeiro é o último dia de fevereiro.
- `+1d` mantém a hora do dia quando o horário de verão começa ou termina. `+24h` são sempre 24 horas.
- `+1m` é recusado, porque pode ser um minuto ou um mês.
- Use `TZ` para testar outro fuso: `TZ=America/New_York npx daylater 2027-03-14T01:59 node server.js`

<a id="jump"></a>

## Mude a data com o app rodando

Em outro terminal:

```sh
npx daylater jump +1d
```

A conta parte da data que o app está vendo. `jump now` volta para a data real. Se houver vários apps rodando, ele escolhe o que foi iniciado na mesma pasta ou pede que você escolha com `--pid`.

**Os timers não pulam.** Um `setTimeout` de uma hora continua levando uma hora real, e a maioria das bibliotecas de cron espera por um timer. Para ver uma tarefa rodar, inicie o app pouco antes do horário dela:

```sh
npx daylater 23:59:50 node worker.js
```

Foi isto que cada uma fez com uma tarefa marcada para a meia-noite:

| Biblioteca          | Iniciada às 23:59:55 | Depois de um `jump`              |
| ------------------- | -------------------- | -------------------------------- |
| `croner` 11.2       | Rodou à meia-noite   | Percebeu em 30 s e rodou uma vez |
| `node-cron` 4.6     | Rodou à meia-noite   | Manteve a espera que já tinha    |
| `node-schedule` 2.1 | Rodou à meia-noite   | Manteve a espera que já tinha    |
| `cron` 5.0          | Rodou à meia-noite   | Manteve a espera que já tinha    |

<a id="check"></a>

## Encontre os testes que vão falhar numa data futura

Alguns testes passam hoje e quebram num dia que já está marcado: um dado de exemplo vence, um mês tem 28 dias, o ano vira. Aí o build fica vermelho para todo mundo sem ninguém ter mexido no código. Para ver isso antes:

```sh
npx daylater check npm test
```

```
2 tests will start failing:

  test/coupon.test.js > renews next month
    on Sun 2027-01-31, but not on every later date that was tried
    renewed in the wrong month
    2 !== 1

  test/coupon.test.js > coupon > gives the discount
    from Thu 2027-08-05 (it still passes on Wed 2027-08-04)
    This coupon has expired

To see it: npx daylater 2027-01-31T21:53 npm test
```

Ele roda os testes na data real e depois uma vez para cada uma destas:

- o próximo 1º de janeiro
- o próximo dia 31 antes de um mês mais curto
- o próximo 29 de fevereiro
- daqui a três anos
- o próximo dia em que o relógio muda, se o seu fuso tiver horário de verão

São cinco ou seis execuções dos seus testes, uma depois da outra. Depois da primeira, ele diz quanto tempo as outras vão levar. Uma falha acrescenta de cinco a oito execuções, para ter certeza dela. Para escolher as datas: `npx daylater check --on +30d,+1y npm test`

**Antes de culpar a data**, a falha precisa acontecer duas vezes naquela data e não acontecer na real. Se ela aparecer numa data só, precisa acontecer quatro vezes. Depois, se o teste também falhar em todas as datas seguintes, ele procura o primeiro dia, por até cinco minutos. Se não, os dias em volta daquela data também podem falhar: teste-os com `--on`. Estes casos aparecem separados:

- **Testes que falham ao acaso.**
- **Testes que também falham daqui a uma hora.** Eles comparam a sua data com algo que continua na real, como um banco ou um arquivo, e passariam no dia.
- **Erros que podem vir de um servidor real**, como um token vencido, quando o teste falha em todas as datas.

**Ele diz "could not test", nunca "ok"**, quando não consegue mostrar que os testes viram a data: um script substituiu o `NODE_OPTIONS`, os resultados vieram de um cache, todos os testes foram pulados ou os testes rodaram num navegador. Se isso aconteceu só com uma parte dos testes, o resto ainda é testado, e o código de saída é `2` quando nada mais falha. Um arquivo seu, como um build, só conta como teste se tiver nome de teste (`a.test.js`, `test/run.js`) ou se for a última coisa que o comando roda.

| Código de saída | Significado                                              |
| --------------- | -------------------------------------------------------- |
| `0`             | Nada falhou por causa da data                            |
| `1`             | Algum teste vai falhar                                   |
| `2`             | Não deu para testar, ou os testes já falham na data real |

Ele dá o nome dos testes do `node:test`, do Vitest e do Jest. Com Mocha, AVA, tape, tap, Jasmine ou uvu, mostra o final da saída. Com `--json`, o stdout traz só o resultado.

Testes que definem a própria data continuam funcionando. Os seus testes gravam os dados de novo a cada execução, alguns com datas futuras, então use um banco de testes.

### Toda semana, no GitHub Actions

```yaml
name: Future dates
on:
  schedule:
    - cron: '0 6 * * 1'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npx daylater check npm test
        env:
          TZ: America/New_York # em UTC e no Brasil o relógio não muda
```

## O que continua na data real

Só o JavaScript que roda no Node.js vê a data nova. O resto do mundo não:

- **O banco de dados.** O `now()` do SQL é a data real. Se uma consulta comparar esse valor com uma data do app, os dois não vão bater.
- **O navegador.** O código que roda nele e o vencimento dos cookies seguem o relógio do computador.
- **Outros serviços e programas que não são Node.js.** Requisições assinadas com data, como as da AWS, e webhooks que conferem o horário podem ser recusados, porque a data do app está longe da deles.
- **Certificados HTTPS.** O Node.js confere com a data real. As suas requisições continuam funcionando, e não dá para usar o daylater para testar um certificado vencido.
- **O cabeçalho `Date`** que o Node.js põe nas respostas HTTP, e as datas dos arquivos.
- **Durações.** `performance.now()`, `process.hrtime()` e os timers não mudam. O `performance.timeOrigin` acompanha a data.

O que o app salva fica salvo com a data que ele viu. Use um banco que você possa jogar fora.

## Se a data não mudou

O daylater carrega um pequeno arquivo em cada processo Node.js por meio de `NODE_OPTIONS` e mantém as opções que você já usa. Um processo fica de fora nestes casos, e o daylater avisa dos dois primeiros quando é um programa Node.js que o inicia:

- **Um script substitui o `NODE_OPTIONS`.** Escreva `NODE_OPTIONS="$NODE_OPTIONS --inspect"` no lugar de `NODE_OPTIONS=--inspect`. O mesmo vale para um script que o seu roda, e para o `cross-env`.
- **Ele foi iniciado com um ambiente vazio**, como em `spawn(command, { env: {} })`. O mesmo vale para um `Worker` com `env` próprio. Passe `{ env: { ...process.env, MEU: '1' } }` no lugar.
- **Ele já estava rodando**, como um daemon ou um contêiner.
- **O código roda dentro de `vm.runInNewContext`.** Com `vm.createContext`, que o Jest usa, funciona.

## Produção

Se `NODE_ENV` for `production`, o daylater se recusa a iniciar. Um app com a data errada pode cobrar clientes, encerrar sessões e salvar registros errados. Para rodar no seu computador uma versão compilada para produção, `npx daylater +31d pnpm start` funciona, desde que você não defina essa variável. Se definir, use `--allow-production`.

## Testado com

Next.js 16.5 (Turbopack e webpack: páginas, rotas, edge runtime e middleware), Vite 8.4, tsx 4.23, Jest 30.5 e Vitest 5.1, no macOS. O `daylater check` também com Jest 29.7, Vitest 1.6 a 4.1 e Mocha 12.0. Os testes rodam no Node.js 22, 24 e 26. `Temporal` funciona onde o Node.js já tem.

Precisa do Node.js 22.18 ou mais novo e não tem dependências.

Para definir a data dentro de um teste, o [`@sinonjs/fake-timers`](https://github.com/sinonjs/fake-timers) ou os timers falsos do seu test runner servem melhor, porque também controlam o `setTimeout`. Para programas que não são Node.js, veja o [libfaketime](https://github.com/wolfcw/libfaketime).

## Como contribuir

O [CONTRIBUTING.md](https://github.com/marden-melo/daylater/blob/main/CONTRIBUTING.md) mostra onde fica cada coisa. Se uma ferramenta ignorar a data, [abra uma issue](https://github.com/marden-melo/daylater/issues) com o comando que você usou. Pode ser em português.

## Apoio

O daylater é gratuito e vai continuar assim. Se ele ajudou você, dá para [apoiar pelo Mercado Pago](https://link.mercadopago.com.br/hangup) ou pelo [GitHub Sponsors](https://github.com/sponsors/marden-melo).

## Licença

[MIT](https://github.com/marden-melo/daylater/blob/main/LICENSE)
