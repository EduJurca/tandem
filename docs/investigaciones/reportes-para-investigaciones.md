# Reportes para investigaciones: propuesta para revisar

29/12/2026 · Estado: **propuesta, sin programar**

> **Documento temporal: hay que borrarlo.** Al cerrar la revisión se elimina entera la carpeta `docs/investigaciones/`: este
> `.md`, los que salgan de la revisión, las imágenes y el medidor. Antes, lo que se decida pasa a `docs/reports.md` y
> `skills/report/SKILL.md`, cuando se programe.

Los reportes son páginas locales donde Claude deja el trabajo y una persona contesta, decide y da el visto bueno.
Hasta ahora sólo los hemos usado para **resolver errores**. Queremos saber cómo tendrían que funcionar para
**investigar**: responder una pregunta con fuentes, decir cuánto nos fiamos y proponer qué hacer.

**Qué te pido.** Repasa esta propuesta entera e intenta tumbarla. Al terminar necesito tres cosas:

1. Qué está mal o falta, por orden de importancia.
2. Tu respuesta a las nueve decisiones del [apartado 7](#7-decisiones-abiertas).
3. La propuesta corregida, lista para programar. No hace falta que programes nada.

También importa **el gasto**: el [apartado 6](#6-consumo-en-qué-se-van-los-tokens-y-cómo-bajarlo) mide en qué se van los tokens y
propone cómo bajarlo sin perder calidad.

Los apartados 2 y 3 están **comprobados** en el código (`main`, commit `667ff0d`). El 4 es **experiencia de uso**. Del 5
en adelante es **hipótesis**, salvo lo que el 6 marca como medido.

---

## 1. Para verlo funcionando

Hace falta Node 22 o superior. Este documento está en el mismo repositorio que hay que revisar:
<https://github.com/EduJurca/tandem>, carpeta `docs/investigaciones/`.

```bash
git clone https://github.com/EduJurca/tandem && cd tandem
cp -R examples/report /tmp/reporte-ejemplo
cli/tandem-report serve /tmp/reporte-ejemplo     # abre http://127.0.0.1:8799/
```

Los datos del ejemplo son inventados. Para leer: `skills/report/SKILL.md` (las normas que sigue Claude),
`docs/reports.md` (qué ve la persona) y `scripts/report-model.mjs` (qué se valida).

## 2. Qué es un reporte hoy

Una carpeta con dos ficheros de datos, las capturas y las respuestas. Un servidor local la convierte en cuatro páginas:

| Página | Para qué |
|---|---|
| Inicio | Lo que espera respuesta, lo que hay por revisar, el plan y lo que está en marcha |
| Plan de hoy | Los pasos del día |
| Tareas | Pestañas: para decidir, por revisar, en marcha, decidido, aparcado y hecho |
| Resumen | Tabla por grupo y estado, y debajo todas las tarjetas |

Cada punto es una **tarjeta**: qué pide, qué hay que cambiar, qué se ha verificado en el código, lo que dice la fuente tal
cual y las capturas. Lo que haya que decidir va como pregunta con opciones, y se contesta en la página.

![Una tarjeta de hoy, con datos inventados](img/hoy-tarjeta.png)

Lo que ya funciona y serviría igual: preguntas cerradas con su imagen dentro, conversación por punto, visto bueno
(«Está bien» o «Hay que cambiar algo»), agentes en marcha a la vista, y capturas marcadas en rojo con un texto.

## 3. Qué pasa si hoy metes una investigación

Lo he probado con la herramienta tal cual:

| Intento | Resultado |
|---|---|
| Un tipo propio, como «hallazgo» | **Error.** Sólo hay cinco: Falta, A medias, Se da por hecho, Hay que decidir y Sin verificar |
| Decir algo sin nombrar ficheros de código | **Error** en los tres primeros tipos |
| Dejarlo como «Sin verificar» | Pasa, pero la tarjeta dice «no se ha leído el código» |
| Una lista de referencias en el punto | **Se ignora**, con un aviso |
| Dos fuentes para un mismo punto | **Error.** Sólo cabe una |
| Un enlace en la fuente o en la cita | Sale como texto: **no se puede pulsar** |

Además, no hay autor, fecha de publicación ni fecha de consulta de una fuente. No hay forma de exportarlo. Y el servidor sólo
escucha en el propio ordenador, así que **otra persona no puede abrir el reporte**.

## 4. Lo que hemos aprendido usándolo

De un reporte real de 72 puntos, con varios agentes. Lo cuenta la sesión de Claude que lo llevó:

- **La tarjeta da por hecho que hay algo que arreglar.** No encaja cuando el resultado es «ya estaba bien», «no se toca» o
  «esto es lo que pasa y por qué».
- **La fecha del texto no es la fecha de lo que describe.** Un punto parecía un malentendido hasta comparar las dos.
- **Hay que saber quién dice cada frase.** Los documentos mezclan la petición y la respuesta.
- **Varias fuentes para un punto**, sobre todo cuando se contradicen.
- **El informe de un agente no basta.** Quien coordina junta los resultados de uno en uno y los comprueba.
- **Lo que más preguntó la persona al revisar** no fue si funcionaba, sino: «¿esto no estaba ya hecho?», «¿quién lo puso y
  por qué?», «¿lo comprobaste?».
- **Un resumen largo se quedó en «demasiado extenso».** Para enseñar algo a otra persona pidió qué documento es, dónde
  está, de qué apartado sale y la imagen con lo importante rodeado.

## 5. Propuesta (hipótesis)

### 5.1 La idea

Una investigación separa siempre tres cosas: **lo que ya se sabía**, **lo que se ha averiguado ahora** y **cómo se ha
comprobado**. Todo lo demás cuelga de ahí.

| Hoy, para errores | En una investigación |
|---|---|
| Punto: algo que cambiar | **Pregunta**: algo que responder |
| Qué pide | Qué se quiere saber y para qué |
| Qué hay que cambiar | **Respuesta corta**, y qué se sabía antes |
| Verificado en el código | **En qué se apoya**: referencias a favor y en contra |
| Falta, A medias… | Respondida, Con reservas, En disputa o Sin respuesta |
| Capturas de antes y ahora | **Captura de cada fuente**, con el pasaje marcado |
| Resuelto | Conclusión revisada por la persona |

### 5.2 Las referencias, como una bibliografía

Una lista única por reporte, numerada. En el texto se cita con `[1]`, que lleva a su ficha. Cada ficha tendría:

- **Quién, qué, dónde y cuándo**: autores, título, quién lo publica, fecha y enlace.
- **Cuándo se consultó.** Las páginas cambian y desaparecen: el 38 % de las que existían en 2013 ya no se abría diez años
  después [2].
- **La frase exacta** en la que nos apoyamos, copiada y sin traducir, y dónde está (página o apartado). El W3C tiene un
  formato para localizar un pasaje por su texto, con lo de antes y lo de después [4].
- **La captura**, con esa frase marcada en rojo.
- **Qué hace por la respuesta**: la apoya, la contradice o da contexto.
- **Qué tipo de fuente es**: original, de segunda mano, opinión o publicidad.

Para los datos usaría un subconjunto de **CSL-JSON** [3], que es un formato abierto para citas. Ya tiene campo para el
enlace, la fecha de publicación y la de consulta, y sólo obliga a poner identificador y tipo.

El [apartado 11](#11-bibliografía) está hecho así, para que juzgues el formato con un caso real.

**Por qué tanta exigencia.** Un estudio de 2026 midió enlaces citados por modelos y agentes: entre el 3 y el 13 % eran
inventados, y los agentes de investigación inventaban en mayor proporción que los modelos con buscador [1]. Una referencia que nadie ha
abierto no debería contar.

### 5.3 Qué resumen haría

Uno por investigación, arriba del todo, de **120 palabras como mucho**, siempre con el mismo orden:

> **Pregunta.** Qué se quería saber.
> **Respuesta.** Una o dos frases.
> **Certeza.** Alta, media o baja, y por qué.
> **Lo que no se ha podido comprobar.**
> **Propuesta.** Qué haría yo.
> **Qué te toca.** La decisión que se espera de ti.

Debajo, una tabla con una fila por pregunta: respuesta corta, certeza y número de fuentes a favor y en contra. El detalle,
en cada tarjeta. La idea de dar la certeza por niveles y en una tabla viene de las revisiones médicas, que usan cuatro
[5]; no digo que haya que aplicar su método entero.

### 5.4 Qué propuestas

- Entre **dos y cuatro opciones**, contando siempre «no hacer nada».
- De cada una: qué se gana, qué cuesta, qué riesgo tiene y en qué referencias se apoya.
- Una **recomendada**, la primera, y qué dato haría cambiar de idea.
- Se deciden con las preguntas que ya existen. Lo decidido puede convertirse en puntos de un reporte de errores.

### 5.5 Cómo se gestionaría

1. **Encargo.** La persona da la pregunta, para qué la quiere y qué queda fuera.
2. **Preguntas.** Claude la parte en preguntas cerradas y la persona las aprueba **antes** de buscar nada.
3. **Búsqueda.** Un agente por **pregunta**, no por documento. Cada uno devuelve afirmaciones con su referencia, y lo que no
   ha podido comprobar.
4. **Comprobación.** Un comando abre cada enlace, busca la frase exacta y hace la captura. Donde no pueda, lo hace otro
   agente. Si la frase no está, la referencia se cae.
5. **Contradicciones.** Se busca a propósito lo que lleve la contraria. Si queda disputa, se dice.
6. **Revisión.** La persona usa «Por revisar», pregunta a pregunta.
7. **Cierre.** Resumen final, propuestas y bibliografía. Con fecha: una investigación caduca.

### 5.6 Qué cambiaría en las páginas

| Página | Cambio |
|---|---|
| Inicio | El resumen de 120 palabras, encima de todo |
| Tareas | Igual: decidir, revisar y en marcha |
| Resumen | La tabla pasa a ser pregunta, respuesta, certeza y fuentes |
| **Bibliografía** (nueva) | Todas las fichas, con su captura y las preguntas que las usan |

Así se vería una tarjeta. Los datos y los números de las citas son inventados:

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Respondida · Certeza media · Rendimiento                            p-03 │
│ ¿Aguanta la herramienta A con 10.000 filas?                              │
│                                                                          │
│ QUÉ SE SABÍA            LO QUE HEMOS AVERIGUADO     CÓMO SE HA COMPROBADO│
│ Nada: sólo la publi-    Sí, hasta 8.000. A partir   Dos fuentes a favor  │
│ cidad del fabricante.   de ahí va lenta [2][5].     y una en contra [7]. │
│                                                                          │
│ No se ha podido comprobar: con más de un usuario a la vez.               │
│ A favor [2] [5]   En contra [7]          ▸ Ver las frases y las capturas │
└──────────────────────────────────────────────────────────────────────────┘
```

### 5.7 Qué rechazaría la comprobación automática

`tandem-report check` ya valida los datos antes de pintar nada. Añadiría estas reglas:

- **Error**: una respuesta sin ninguna referencia, una cita `[9]` que no existe, o una referencia web sin enlace o sin fecha
  de consulta.
- **Error**: certeza alta con una sola fuente, o sin decir por qué.
- **Aviso**: una referencia que nadie cita, sin frase exacta o sin captura.
- **Aviso**: una pregunta en la que nadie ha buscado lo contrario.

### 5.8 Cómo quedarían los datos

Ejemplo inventado. Los nombres de los campos van en inglés, como en el resto del código.

```json
{
  "type": "research",
  "title": "¿Nos vale la herramienta A?",
  "references": [
    {
      "id": "fab-2026", "type": "webpage",
      "title": "Límites de la herramienta A", "author": [{ "literal": "Fabricante A" }],
      "issued": { "date-parts": [[2026, 3, 1]] },
      "accessed": { "date-parts": [[2026, 12, 29]] },
      "URL": "https://example.org/limites",
      "quote": { "exact": "up to 8,000 rows", "where": "apartado «Limits»" },
      "capture": "captures/ref-fab-2026.png",
      "nature": "primary"
    }
  ],
  "items": [
    {
      "id": "p-03", "group": "Rendimiento",
      "question": "¿Aguanta con 10.000 filas?",
      "known": "Sólo la publicidad del fabricante.",
      "answer": "Hasta 8.000. A partir de ahí va lenta.",
      "certainty": { "level": "medium", "why": "Dos fuentes coinciden y una no." },
      "evidence": [{ "ref": "fab-2026", "role": "supports" }],
      "unverified": ["Con más de un usuario a la vez."]
    }
  ]
}
```

Dos avisos. `quote`, `capture` y `nature` **no son de CSL**: son nuestros. Y `question` ya existe hoy con otro
significado (la pregunta para la persona), así que habría que cambiar uno de los dos nombres.

## 6. Consumo: en qué se van los tokens y cómo bajarlo

**En corto:**

- **Cuánto:** el reporte real gastó unos 475 millones de tokens, que a precio de API son **272 $**.
- **En qué:** en lo que entra en la conversación (ficheros, salidas de comandos, código), que se guarda y se relee en cada paso.
  Los agentes son el 53 % del coste. Las capturas, casi nada.
- **Qué probaría primero:** agentes con Sonnet para buscar y leer, y Opus para concluir. Hasta un 26 % menos, si aguanta la
  calidad.
- **Una investigación de cinco preguntas:** unos 60 $ como se trabaja hoy y unos 37 $ con los cambios. Es una apuesta.

El 6.1 y el 6.2 están **medidos** en los registros de Claude Code. El 6.3 y el 6.5 son **hipótesis**; el 6.4, opinión con motivos.

### 6.1 Cuánto se gasta hoy

Dos sesiones del 29/12/2026. Una llevó el reporte real de 72 puntos con 27 agentes, durante seis horas y media; la otra
programó los reportes.

| | Reporte real: quien coordina | Reporte real: los 27 agentes | Programar los reportes |
|---|---|---|---|
| Modelo | Opus 5.6 | Opus 5.6 | Fable 5.2 y Opus 5.6 |
| Pasos | 1.018 | 1.033 | 462 |
| Tokens releídos | 252,2 millones | 199,9 millones | 204,2 millones |
| Tokens guardados en caché | 6,7 millones | 12,8 millones | 2,0 millones |
| Tokens escritos por Claude | 1,2 millones | 2,0 millones | 0,9 millones |
| **Equivale a** | **129 $** | **144 $** | **92 $** |

Los dólares son el precio de la API [7]. **Con suscripción no se paga así**: gasta del límite del plan. Sirven para comparar,
porque un token no vale siempre lo mismo. Precio por millón:

| Modelo | Entrada | Guardar (5 min / 1 h) | Releer | Salida |
|---|---|---|---|---|
| Fable 5.2 | 8 $ | 10 $ / 16 $ | 0,20 $ | 40 $ |
| Opus 5.6 | 4 $ | 5 $ / 8 $ | 0,20 $ | 20 $ |
| Sonnet 5.6 | 2 $ | 2,50 $ / 4 $ | 0,10 $ | 10 $ |
| Haiku 5.5, hasta 100.000 tokens | 0,10 $ | 0,125 $ / 0,20 $ | 0,01 $ | 0,50 $ |

En el reporte real, releer es el **95 % de los tokens** pero sólo el **33 % del coste**. Guardar es el 43 % y escribir, el 24 %.

**Ojo:** esas cifras incluyen programar las tareas del reporte, no sólo llevarlo. No se puede separar. Y dos agentes seguían
trabajando al medir.

### 6.2 Qué pesa y qué no

Lo que más pesa:

- **Lo que entra en la conversación.** Sin contar los resúmenes, cada paso añade unos 10.100 tokens en los agentes y 4.300 en
  quien coordina. Al menos el 81 % y el 72 % no lo escribe Claude: son ficheros, salidas de comandos y capturas. Entra una vez, pero se relee en cada
  paso [6].
- **Los agentes: el 53 % del coste.** Cada uno empieza de cero y vuelve a leer lo suyo. De media, 5,3 $; el mayor gastó 2,6
  veces lo que uno normal.
- **Resumir la conversación: el 10 %.** Pasó 39 veces entre la sesión y los agentes.

Lo que parecía caro y no lo es:

- **Las capturas.** Quien coordina miró 228: cerca del 3 % de su coste. Una de 1288 × 760 son 1.288 tokens [8].
- **Las normas que carga Claude** (`SKILL.md`): unos 8.000 tokens, cerca del 1 %.
- **La caché que caduca** por una pausa: una sola vez.

En la sesión de programar, poner el reporte al día costó el 9 % y sacar capturas, el 11 %. Repetir 35 órdenes idénticas porque
lo pidió el control de permisos, el 6 %. Cambiar de modelo a media conversación, el 3 % de una vez.

Los datos también cuentan: leer entero el reporte de 72 puntos son unos 82.000 tokens. Un punto suelto, unos 1.100.

### 6.3 Cómo bajarlo

El ahorro es sobre los 272 $ del reporte real, a ojo. **No se suman**: unos se comen a otros.

| # | Qué | Ahorro | Qué se puede perder |
|---|---|---|---|
| 1 | **Un modelo para cada cosa.** Buscar y leer, con Sonnet 5.6; las conclusiones, con Opus o Fable | Hasta el 26 %, si todos los agentes pasan a Sonnet y gastan los mismos tokens | Calidad al interpretar. Es lo primero que hay que probar |
| 2 | **Que los agentes lean menos.** El encargo dice qué fichero y qué líneas, o qué página y apartado. Las salidas largas, recortadas | Cerca del 8 %, si entra un tercio menos | Lo de alrededor, que a veces explica el problema |
| 3 | **Empezar de cero en cada tarea**, en vez de resumir una conversación larga. El estado ya está en el reporte | Cerca del 7 % | Lo que nadie apuntó en el reporte |
| 4 | **Comprobar las citas con un comando**, no con un agente: abre el enlace, busca la frase y hace la captura | Un agente menos por investigación | Los PDF y las páginas con contraseña seguirían necesitando un agente |
| 5 | **Ver y cambiar un solo punto** con un comando, sin leer ni reescribir el fichero entero | Parte del 9 % de poner el reporte al día | Nada a la vista, pero hay que programarlo |
| 6 | **Juntar órdenes en un paso** y no cambiar de modelo a media conversación | Sin calcular | Si falla una orden, cuesta más ver cuál |

El 1, el 2, el 3 y el 6 son costumbres: se pueden probar mañana. El 4 y el 5 hay que programarlos.

Sobre el 3: en la sesión de programar he simulado cortar al llegar a 300.000 o 400.000 tokens, con dos supuestos a ojo que
están escritos en el medidor. Resumiendo se ahorra entre el
12 y el 14 %; empezando de cero, entre el 22 y el 26 %. Resumir más a menudo, a los 200.000, **sale más caro**.

### 6.4 Qué no recortaría

- **Probar cada cambio en pantalla, con su captura.** Ahí salieron fallos que el código no enseñaba, y cuesta poco.
- **Leer lo que la persona ya ha contestado** antes de tocar nada. Cuando no se hizo, hubo que deshacer trabajo.
- **Que quien coordina revise lo de cada agente** antes de juntarlo.
- **La frase exacta de cada referencia.** Es lo que evita las inventadas.

### 6.5 Cuánto costaría una investigación

Una apuesta, para cinco preguntas:

- **Como se trabaja hoy: unos 60 $.** Seis agentes de 5,3 $, uno por pregunta y otro que comprueba, más 4,8 $ de coordinar cada
  uno.
- **Con las ideas 1 y 4: unos 37 $.** Cinco agentes con Sonnet, y las citas las comprueba un comando.

El sesgo: salen de agentes que programaban y probaban. Los que buscan pueden gastar bastante menos, o más si leen PDF largos.

### 6.6 Cómo comprobar que no se pierde calidad

Al lado de este documento va `medir-consumo.py`. Sólo suma tamaños: no imprime ni guarda nada de lo que se dijo.

```bash
python3 -I docs/investigaciones/medir-consumo.py ~/.claude/projects/<proyecto>/<sesión>.jsonl
```

La misma pregunta, dos veces, cambiando **una sola cosa**. Se compara el coste, cuántas citas están donde dicen y si la persona
tomaría la misma decisión. Si el coste baja y lo demás aguanta, se queda. Con una sola prueba puede ser casualidad: mejor tres.

## 7. Decisiones abiertas

Con lo que haría yo. Dime en cuáles no estás de acuerdo y por qué.

| # | Decisión | Mi recomendación | La duda |
|---|---|---|---|
| 1 | ¿Ampliar esta herramienta o hacer otra? | Ampliar, con un tipo de reporte: `errores` o `investigación` | Puede acabar siendo dos herramientas en una |
| 2 | ¿Puede cada reporte definir sus estados? | No: dos juegos fijos, uno por tipo | La norma actual es que **sólo cambian los grupos**, para que todos se lean igual |
| 3 | ¿Cuántos niveles de certeza? | Tres, y siempre con el motivo | ¿Dirán lo mismo dos agentes ante las mismas fuentes? |
| 4 | ¿Formato propio o CSL-JSON? | Un subconjunto de CSL-JSON | Falta probar que un gestor de bibliografía lo abre con nuestros campos añadidos |
| 5 | ¿Basta con el enlace? | No: enlace, frase exacta y captura | Es más lento. ¿Merece la pena en todas o sólo en las que sostienen la respuesta? |
| 6 | ¿Quién comprueba los enlaces? | Un comando aparte, con red. `check` sigue sin salir a internet | ¿Cada cuánto se repite? |
| 7 | ¿Cómo lo ve otra persona? | Exportar a un PDF o a un solo fichero HTML | ¿Se pierde poder contestar? |
| 8 | ¿Cómo se cita en el texto? | Con número, `[1]` | Si se borra una fuente, cambian los números |
| 9 | ¿Qué modelo hace cada cosa? | Sonnet busca, un comando comprueba las citas y Opus concluye | ¿Se nota en la calidad? Falta la prueba del 6.6 |

## 8. Riesgos

- **Referencias inventadas.** Lo más grave. Por eso la comprobación no la hace quien buscó, y pide frase y captura.
- **Frase real, conclusión falsa.** La captura prueba que está escrito, no que signifique eso. Esto sólo lo ve una persona.
- **Páginas con instrucciones para la IA.** Lo que diga una web es un dato, nunca una orden. Al hacer los enlaces
  pulsables, sólo `http` y `https`.
- **Derechos y datos personales.** Las capturas son de páginas ajenas: se quedan en la carpeta del reporte, fuera de git.
  Las ocho de este documento son la excepción, para enseñar el formato.
- **Buscar sólo lo que nos da la razón.** Por eso el paso 5 es obligatorio.
- **Ahorrar donde no toca.** Quitar comprobaciones baja el gasto hoy y lo sube cuando hay que deshacer.
- **Demasiado aparato.** Si preparar un reporte cuesta más que leer tres páginas, no se usará.

## 9. Cómo sabríamos que funciona

Una prueba con **una investigación de verdad**, pequeña, de tres a cinco preguntas. Vale si:

- Otra persona entiende la respuesta leyendo sólo el resumen.
- Coge tres referencias al azar y encuentra la frase en su sitio.
- Sabe decir qué no se ha podido comprobar.
- Toma la decisión en la página, sin preguntar por el chat.

La alternativa barata, para comparar: hacer esa misma investigación en un documento normal, con esta misma bibliografía. Si
sale igual de bien, no hay que programar nada.

## 10. Para empezar

Clona el repositorio, abre Claude dentro y pégale esto:

```text
Lee entero docs/investigaciones/reportes-para-investigaciones.md. Después lee skills/report/SKILL.md, docs/reports.md
y scripts/report-model.mjs, y abre el ejemplo en el navegador.

Quiero una revisión crítica, no un resumen. No programes nada ni abras ninguna PR.

1. Comprueba los apartados 2 y 3 contra el código. Dime qué no es verdad.
2. Abre las ocho referencias del apartado 11 y busca en cada una la frase citada. Dime si está y si el documento
   dice de ella más de lo que dice.
3. Busca cómo lo resuelven otras herramientas de investigación con bibliografía. Cita la fuente de cada cosa, con
   enlace y frase exacta.
4. Responde a las nueve decisiones del apartado 7. Di dónde no estás de acuerdo con la recomendación.
5. Haz a mano una investigación pequeña, de tres preguntas, con el formato propuesto. Cuenta qué ha estorbado y qué
   ha faltado.
6. Revisa el apartado 6. Mide una sesión tuya con docs/investigaciones/medir-consumo.py, repasa las cuentas y dime qué ahorro no te crees.
   Propón otros, con lo que se podría perder en cada uno.
7. Si dejas la revisión en un .md, que sea dentro de docs/investigaciones/: esa carpeta se borra al cerrar la revisión.
   No la borres tú.
8. Devuelve: problemas por orden de importancia, respuestas a las decisiones y la propuesta corregida.

Separa siempre lo que has comprobado de lo que supones.
```

Los puntos 1, 2, 3, 5 y 6 no dependen entre sí: pueden ir en paralelo, con un agente cada uno.

## 11. Bibliografía

Consultadas el 29/12/2026. En las capturas he ocultado los avisos de cookies y he añadido las marcas rojas.

**[1]** Rao, D., Wong, E. y Callison-Burch, C. (3 de abril de 2026). *Detecting and Correcting Reference Hallucinations in
Commercial LLMs and Deep Research Agents*. arXiv:2604.03173. <https://arxiv.org/abs/2604.03173>
- **Frase:** «3–13% of citation URLs are hallucinated […] Deep research agents generate substantially more citations per
  query than search-augmented LLMs but hallucinate URLs at higher rates». Resumen del artículo.
- **Para qué:** por qué hay que abrir cada referencia. **Tipo:** original; la versión que cito está en arXiv.
- **Ojo:** mide enlaces, no citas falsas ni conclusiones equivocadas. He leído el resumen, no el artículo entero.

![Referencia 1](img/ref-1-rao-2026.png)

**[2]** Chapekis, A., Bestvater, S., Remy, E. y Rivero, G. (17 de mayo de 2024). *When Online Content Disappears*. Pew
Research Center. <https://www.pewresearch.org/data-labs/2024/05/17/when-online-content-disappears/>
- **Frase:** «38% of webpages that existed in 2013 are no longer accessible a decade later». Subtítulo.
- **Para qué:** por qué guardar la fecha de consulta y una captura. **Tipo:** original.

![Referencia 2](img/ref-2-pew-2024.png)

**[3]** Citation Style Language. *csl-data.json*, esquema de datos de entrada. Repositorio `citation-style-language/schema`,
rama `master`, sin fecha.
<https://github.com/citation-style-language/schema/blob/master/schemas/input/csl-data.json>
- **Qué dice:** 103 campos y 45 tipos de documento; obligatorios, sólo `type` e `id`. Incluye `URL`, `issued` y `accessed`.
- **Para qué:** el formato de los datos. **Tipo:** original.

![Referencia 3](img/ref-3-csl.png)

**[4]** Sanderson, R., Ciccarese, P. y Young, B. (eds.) (23 de febrero de 2017). *Web Annotation Data Model*. Recomendación
del W3C. <https://www.w3.org/TR/annotation-model/>
- **Frase:** «This Selector describes a range of text by copying it, and including some of the text immediately before (a
  prefix) and after (a suffix) it». Apartado 4.2.4.
- **Para qué:** cómo decir dónde está una frase sin depender de la página. **Tipo:** original.

![Referencia 4](img/ref-4-w3c-2017.png)

**[5]** Schünemann, H. J., Higgins, J. P., Vist, G. E., Glasziou, P., Akl, E. A., Skoetz, N. y Guyatt, G. H. (2024). *Chapter
14: Completing 'Summary of findings' tables and grading the certainty of the evidence*. En *Cochrane Handbook for Systematic
Reviews of Interventions*, versión 6.5.
<https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-14>
- **Frase:** «The GRADE approach specifies four levels of the certainty for a body of evidence for a given outcome: high,
  moderate, low and very low». Puntos clave.
- **Para qué:** certeza por niveles y una tabla de hallazgos. **Tipo:** original.
- **Ojo:** es un método para estudios médicos. Aquí sólo tomo la idea.

![Referencia 5](img/ref-5-cochrane-2024.png)

**[6]** Anthropic. *Manage costs effectively*. Documentación de Claude Code, sin fecha.
<https://code.claude.com/docs/en/costs>
- **Frase:** «Claude Code re-reads that history at the cached token rate, so a one-line question in a session that has been
  open all day still draws usage for the whole conversation». Apartado «Why usage climbs in a long session».
- **Para qué:** por qué pesa tanto una conversación larga. **Tipo:** original, del fabricante.

![Referencia 6](img/ref-6-claude-code-costes.png)

**[7]** Anthropic. *Pricing*. Documentación de Claude Platform, sin fecha.
<https://platform.claude.com/docs/en/about-claude/pricing>
- **Qué dice:** el precio por millón de tokens de cada modelo. Apartado «Model pricing».
- **Para qué:** pasar los tokens a dólares. **Tipo:** original, del fabricante. **Ojo:** los precios cambian.

![Referencia 7](img/ref-7-precios.png)

**[8]** Anthropic. *Vision*. Documentación de Claude Platform, sin fecha.
<https://platform.claude.com/docs/en/build-with-claude/vision>
- **Frase:** «Each patch is a 28×28-pixel block of the image, referred to as a visual token». Apartado «Resolution and token
  cost».
- **Para qué:** cuánto cuesta mirar una captura. **Tipo:** original, del fabricante.

![Referencia 8](img/ref-8-imagenes.png)
