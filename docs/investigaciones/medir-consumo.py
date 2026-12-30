#!/usr/bin/env python3
"""Mide en qué se van los tokens de una sesión de Claude Code.

Uso:  python3 -I medir-consumo.py ~/.claude/projects/<proyecto>/<sesión>.jsonl
Los agentes tienen su propio registro, en <sesión>/subagents/*.jsonl: se miden igual, de uno en uno.

Sólo suma tamaños: no imprime ni guarda nada de lo que se dijo. El registro no es una API de Claude Code:
si una versión lo cambia, puede dejar de cuadrar.
"""
import collections
import datetime
import json
import sys

# Dólares por millón de tokens: entrada, escribir en caché (1 h), leer de caché, salida. Escribir en la caché de
# 5 minutos cuesta 1,25 veces la entrada.
# https://platform.claude.com/docs/en/about-claude/pricing · consultado el 30/12/2026
PRICES = {
    'fable-5-2': (8, 16, 0.20, 40),
    'opus-5-6': (4, 8, 0.20, 20),
    'opus-5-5': (4, 8, 0.20, 20),
    'sonnet-5-6': (2, 4, 0.10, 10),
    'haiku-5-5': (0.10, 0.20, 0.01, 0.50),
}
# Haiku 5.5 cobra otra tarifa a la petición que pasa de 100.000 tokens de entrada, contando lo que lee de caché.
LONG = {'haiku-5-5': (100_000, (0.50, 1, 0.05, 2.50))}
UNKNOWN = (0, 0, 0, 0)  # un modelo sin precio no entra en el coste, y se avisa
LETTERS = 2.25     # letras por token, medido en una sesión en español con mucho código; sólo para repartir
IMAGE = 1400       # tokens por captura, la mediana medida en esa sesión
SUMMARY = 10_000   # tokens que se escriben al resumir la conversación, a ojo
REREAD = 30_000    # tokens que hay que volver a leer al empezar de cero, a ojo


def price(model, prompt):
    name = next((k for k in PRICES if k in (model or '')), None)
    if name in LONG and prompt > LONG[name][0]:
        return LONG[name][1]
    return PRICES.get(name, UNKNOWN)


def dollars_text(cost):
    return f'{cost:.2f} $' if cost >= 1 else f'{cost:.4f} $'  # un agente suelto puede no llegar al céntimo


def size(content):
    """(letras, imágenes) de un resultado."""
    if isinstance(content, str):
        return len(content), 0
    letters = images = 0
    for x in content or []:
        if not isinstance(x, dict):
            continue
        if x.get('type') == 'image':
            images += 1
        elif x.get('type') == 'text':
            letters += len(x.get('text', ''))
        elif 'content' in x:
            a, b = size(x['content'])
            letters += a
            images += b
    return letters, images


def main(path):
    steps, events, cuts, tools = collections.OrderedDict(), [], [], {}
    repeated, last = 0, None
    for line in open(path, encoding='utf-8', errors='replace'):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get('isSidechain') and '/subagents/' not in path:
            continue
        if e.get('subtype') == 'compact_boundary':
            cuts.append(len(steps))
        m = e.get('message') or {}
        content = m.get('content')
        if e.get('type') == 'assistant':
            if m.get('id') and m.get('usage'):
                first = steps.get(m['id'], (0, 0, e.get('timestamp')))[2]
                steps[m['id']] = (m['usage'], m.get('model'), first)
            for b in content or []:
                if not isinstance(b, dict):
                    continue
                if b.get('type') == 'text':
                    events.append((len(steps), 'textos para la persona', len(b['text']) / LETTERS))
                elif b.get('type') == 'tool_use':
                    text = json.dumps(b.get('input', {}), ensure_ascii=False)
                    tools[b['id']] = b['name']
                    events.append((len(steps), 'órdenes y código que escribe Claude', len(text) / LETTERS))
                    if b['name'] == 'Bash':
                        repeated += text == last
                        last = text
        elif e.get('type') == 'user':
            if isinstance(content, str):
                events.append((len(steps), 'mensajes y avisos que le llegan', len(content) / LETTERS))
            for x in content if isinstance(content, list) else []:
                if isinstance(x, dict) and x.get('type') == 'text':
                    events.append((len(steps), 'mensajes y avisos que le llegan', len(x['text']) / LETTERS))
                elif isinstance(x, dict) and x.get('type') == 'tool_result':
                    letters, images = size(x.get('content'))
                    kind = 'capturas que mira' if images else 'salidas de comandos' if tools.get(x.get('tool_use_id')) == 'Bash' else 'otros resultados'
                    events.append((len(steps), kind, letters / LETTERS + images * IMAGE))
    if not steps:
        sys.exit('no hay pasos con consumo en ese fichero')

    total, money, sizes, rates = collections.Counter(), collections.Counter(), [], []
    unpriced = collections.defaultdict(lambda: [0, 0])
    models, saved_again, previous = collections.Counter(), collections.defaultdict(lambda: [0, 0, 0.0]), None
    for n, (usage, model, when) in enumerate(steps.values()):
        fresh, write, read, out = (usage.get(k) or 0 for k in ('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'))
        p = price(model, fresh + write + read)
        models[model] += 1
        if p is UNKNOWN and fresh + write + read + out:  # los avisos de Claude Code salen como «<synthetic>», sin tokens
            unpriced[model][0] += 1
            unpriced[model][1] += fresh + write + read + out
        hour = (usage.get('cache_creation') or {}).get('ephemeral_1h_input_tokens', write)
        write_cost = p[1] if not write else (hour * p[1] + (write - hour) * p[0] * 1.25) / write
        when = datetime.datetime.fromisoformat(when.replace('Z', '+00:00'))
        if write > 30_000 and write > (fresh + write + read) / 2:
            pause = (when - previous[0]).total_seconds() / 60 if previous else 0
            why = ('al empezar' if not previous else 'tras un resumen' if n in cuts else 'cambio de modelo' if previous[1] != model
                   else 'pausa de más de 1 h' if pause > 60 else 'pausa de más de 5 min' if pause > 5 else 'otro motivo')
            again = saved_again[why]
            again[0] += 1
            again[1] += write
            again[2] += write * write_cost / 1e6
        previous = (when, model)
        for name, tokens, cost in (('entrada nueva', fresh, p[0]), ('escribir en caché', write, write_cost), ('releer la conversación', read, p[2]), ('lo que escribe Claude', out, p[3])):
            total[name] += tokens
            money[name] += tokens * cost / 1e6
        sizes.append(fresh + write + read)
        rates.append(p)
    cost = sum(money.values())

    def share(dollars):
        return f'{100 * dollars / cost:3.0f} % del coste' if cost else 'sin coste conocido'

    print(f'Pasos: {len(steps)} · modelos: {dict(models)} · conversación resumida {len(cuts)} veces')
    print(f'Tamaño de la conversación por paso: media {sum(sizes) // len(sizes):,} · máximo {max(sizes):,} · mínimo {min(sizes):,}')
    for model, (times, tokens) in unpriced.items():
        print(f'AVISO: no sé el precio de «{model}» ({times} {"paso" if times == 1 else "pasos"}): sus {tokens:,} tokens NO están en el coste. Ponlo en PRICES.')
    print(f'Equivalente a precio de API: {dollars_text(cost)}{", sin contar lo del aviso" if unpriced else ""} (con suscripción no se paga así; sirve para comparar)\n')
    for name, tokens in total.most_common():
        print(f'  {name:26} {tokens:>13,} tokens  {share(money[name])}')

    print('\nVeces que se guardó de nuevo la conversación entera:')
    for why, (times, tokens, dollars) in sorted(saved_again.items(), key=lambda x: -x[1][2]):
        print(f'  {why:26} {times:3} veces  {tokens:>11,} tokens  {share(dollars)}')

    # Qué llena la conversación: cada cosa pesa su tamaño por los pasos que quedan hasta el siguiente resumen.
    limits = cuts + [len(steps)]
    weight, amount = collections.Counter(), collections.Counter()
    for step, kind, tokens in events:
        amount[kind] += tokens
        weight[kind] += tokens * (next(b for b in limits if b >= step) - step)
    print('\nQué ocupa la conversación que se relee (reparto aproximado):')
    for kind, w in weight.most_common():
        print(f'  {kind:38} {amount[kind] / 1000:5.0f} mil tokens  {100 * w / sum(weight.values()):3.0f} %')
    print(f'  órdenes repetidas idénticas y seguidas: {repeated}')

    if not cost:
        return
    # Y si se cortara antes: se relee menos, pero cada corte se paga. Al resumir se escribe el resumen y se guarda
    # lo que queda; al empezar de cero se vuelven a leer las instrucciones y los ficheros que hagan falta.
    after = [sizes[c] for c in cuts if c < len(sizes)]
    kept = sum(after) // len(after) if after else min(sizes) + 60_000
    fresh_start = min(sizes) + REREAD
    done = sum((sizes[c] * rates[c][1] + SUMMARY * rates[c][3]) / 1e6 for c in cuts if c < len(sizes))

    def saving(limit, base, written):
        now, before, spent, times = sizes[0], sizes[0], 0.0, 0
        for real, p in zip(sizes, rates):
            now += max(0, real - before) if real >= before else 0
            before = real
            if now > limit:
                spent += (now * p[2] + written * p[3] + base * p[1]) / 1e6
                now, times = base, times + 1
            spent += now * p[2] / 1e6
        return times, 100 * (money['releer la conversación'] + done - spent) / cost

    print(f'\nSi se cortara la conversación al llegar a… (al resumir quedan ~{kept:,} tokens; de cero, ~{fresh_start:,})')
    for limit in (200_000, 300_000, 400_000, 500_000, 700_000):
        a, b = saving(limit, kept, SUMMARY), saving(limit, fresh_start, 0)
        print(f'  {limit // 1000:4} mil: resumiendo {a[0]:2} veces, {a[1]:+4.0f} % · de cero {b[0]:2} veces, {b[1]:+4.0f} %')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
