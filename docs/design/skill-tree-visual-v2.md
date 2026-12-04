---
id: ДИЗАЙН-skill-tree-visual-v2
тип: проект
статус: черновик
версия: 0.2
обновлён: 01.12.2026
владелец: Владелец продукта
область: web
---
# ДИЗАЙН-skill-tree-visual-v2 — Анимированное дерево талантов и центральная модалка узла

> **Приёмка (дословно из брифа):** «Вместо канваса должен быть красивый анимированный граф, как дерево талантов, масштабируемый, но красивый и с анимациями. Текст темы должен быть не в сайдбаре, а по центру экрана в открывающемся красивом окне, тоже с анимациями и эффектами».

## 0. Контекст, триаж и направление

### Решение 1. Направление карты хранителя зафиксировано до правок
<!-- @единица id=решение-1 вид=решение имя="Направление карты хранителя зафиксировано до правок" -->

Триаж: **re-layout + новый визуальный язык**, задан владельцем в брифе — меняется композиция (канвас → граф, сайдбар → центр) и характер (прямоугольные карточки → медальоны). Гейт направления пройден до работы; polish-режим не применяется.

- **Product:** «Древо навыков» — путь от закрытого узла к изученному читается как маршрут, а не как таблица.
- **Character:** карта хранителя — латунные медальоны на тёмном атласе, точные засечки и звёздная пыль; тёплая инструментальность вместо игровой помпезности.
- **World:** обсерватория — координатная сетка, ветви-созвездия, цвет ветви живёт в рёбрах и медальонах, хром остаётся нейтральным.
- **Moments:** разблокировка — импульс по ребру и вспышка кольца; открытие узла — лист material поднимается в центр экрана.
- **Signature:** шестиугольный медальон с иконкой `BranchIcon` по центру и пульсирующим кольцом только у доступных узлов.

Template check: заменить имя продукта — останется абстрактный граф; медальон с иконкой ветви и пульсом делает экран узнаваемым именно как дерево навыков. Запрещены слова-пустышки (clean, modern, sleek, minimal, premium).

Источник стека (прочитано до проектирования): `web/package.json` — React 18, `@xyflow/react` 12, `framer-motion` 11, Tailwind 3, zustand, `react-markdown` + `rehype-sanitize`, `lucide-react`; токены и ключевые кадры — `web/src/styles/index.css`, `web/tailwind.config.js`. Используемые компоненты: `TreeNodeCard.tsx`, `SkillTreeCanvas.tsx`, `NodePanel.tsx`, `BranchIcon.tsx`, строки — `web/src/locales/ru.ts`, состояния — `web/src/lib/progression.ts`. Новые UI-библиотеки и новые шрифты не вводятся.

## 1. Единая точка управления

Все цвета, размеры, тайминги и текстовые роли берутся из существующих токенов `--ink-*`, `--parchment`, `--muted`, `--faint`, `--brass`, `--good`, `--warn`, `--bad`, `--line`, `--line-strong`, `--node-bg`. Новые значения объявляются **один раз** в area-(scope) `.talent-tree` и в `.node-modal` и не дублируются в правилах элементов:

| Scope-переменная | Значение | Назначение |
|---|---|---|
| `--talent-node-size` | 96px | внешний диаметр медальона в fx-координатах и в CSS |
| `--talent-node-ring` | 8px | шаг внутренних колец |
| `--talent-node-hit` | 180px | ширина зоны клика `talent-node` |
| `--talent-edge-width` | 2px | базовая ширина активного ребра |
| `--talent-pulse-duration` | 2400ms | пульс доступного узла |
| `--talent-flow-duration` | 1200ms | поток по активному ребру |
| `--talent-draw-duration` | 480ms | прорисовка после разблокировки |
| `--modal-width` | 880px | ширина листа на десктопе |
| `--modal-radius` | 28px | радиус листа на десктопе |
| `--modal-in` | 420ms cubic-bezier(0.22, 1, 0.36, 1) | вход листа |
| `--modal-out` | 240ms cubic-bezier(0.4, 0, 1, 1) | выход листа |

Типографика только из Tailwind-токенов проекта: `font-display` (заголовки), `font-sans` (тело), `font-mono` (тир, XP, служебные метки). Хардкод `font-family`, `font-size` и цветов текста внутри классов компонента запрещён. Вес и кегль задаются на уровне модуля, не у каждого элемента.

## 2. Геометрия медальона

### Решение 2. Шестиугольник вместо прямоугольной карточки
<!-- @единица id=решение-2 вид=решение имя="Медальон вместо прямоугольной карточки" -->

Форма — **правильный шестиугольник с горизонтальными верхней и нижней гранями** (flat-top), `clip-path: polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)`. Почему не круг: круг читается как индикатор состояния/точка на карте, а не как узел. Почему не прямоугольник: прямоугольник наследует семантику «карточка/панель» и спорит с модалкой. Шестиугольник даёт шесть лучей для рёбер, горизонтальные грани под бейдж и чип, и плотную посадку без визуального слипания соседей.

Все размеры — fx-координаты при zoom 1; 1 fx = 1 CSS px. Зона клика `talent-node` — **180×160**, медиана медальона совпадает с центром зоны по X; минимальный zoom 0.5 даёт видимый медальон 48px (тап ≥44px).

| Класс | Геометрия внутри зоны 180×160 | Содержание и роль |
|---|---|---|
| `talent-node` | 180×160, `position: relative`, без фона и рамки | корень узла, единственная область клика и фокуса; не рисует прямоугольный контур |
| `talent-node__medallion` | 96×96, `left: 42`, `top: 4`; clip-path по шестиугольнику; ring 1 — 80×80 (inset 8), ring 2 — 64×64 (inset 16), core — 48×48 (inset 24) | тело медальона; цвет обводки и fill по состоянию; `box-shadow`, не `filter: blur()` |
| `talent-node__icon` | 36×36, центр в (90, 52) зоны | `BranchIcon name={node.icon}` по центру, `strokeWidth=1.5`, цвет `parchment`; `aria-hidden` |
| `talent-node__badge` | 20×20, `left:146`, `top:6` (центр 156,16), вне медальона | номер тира из `ru.node.tier(n)`; полный текст — в `aria-label` узла |
| `talent-node__xp` | 18px высотой, центр по X, `top: 104` | `ru.node.xp(n)`, `font-mono`, 11px, цвет `brass` |
| `talent-node__label` | `top: 124`, две строки по 14px / line-height 18, clamp 2 | `node.title`, `font-display`, цвет `parchment`; центрировано |
| `talent-node__glyph` | 16×16, центр в (124, 88) | иконка состояния (Lock / Sparkles / FlaskConical / Check), `aria-hidden` |
| `talent-node__pulse` | 108×108, концентричен медальону, `z-index: -1` | только у `available`, `transform`/`opacity`, без JS-тиков |
| `talent-node__tooltip` | 220px шириной, под подписью, `z-index: 30` | `role=tooltip`, `aria-describedby` только при показе; данные из `ru.node.*` |

Внутренние кольца рисуются как вложенные шестиугольники с тем же clip-path и уменьшенным на `--talent-node-ring` размером; ring 2 у `completed` становится сплошным. Никаких SVG-иллюстраций «от руки»: иконки только из `lucide-react` через `BranchIcon`.

Раскладка ветви: `NODE_X_GAP = 200`, `NODE_Y_GAP = 176` вместо 312/176; зазоры больше зоны 180×160 — 20px по X (200 − 180) и 16px по Y (176 − 160) — поэтому подпись и бейдж не заходят на соседей. Координаты из БД сохраняются, но нормализуются к неотрительному началу, как сейчас. Handle: `source` — `Position.Right`, `target` — `Position.Left`, 1.5×1.5, прозрачные, в левой и правой вершинах медальона.

## 3. Четыре состояния узла

`nodeState()` из `web/src/lib/progression.ts` остаётся единственным источником состояния. Цвета — только токены; свечение — `box-shadow`, не `filter` на каждый узел.

| Состояние | Обводка | Fill | Свечение | Иконка / глиф | Opacity | Анимация |
|---|---|---|---|---|---|---|
| `locked` | `--line-strong` + 20% `--faint` | `--node-bg` при 45% | нет | вместо `BranchIcon` — только замок (Lock 14px) и требование | 0.55 | нет; узел не открывается: клик, дабл-клик, Enter и deep-link заблокированы; tooltip с причиной из `ru.node.lockedBody` сохраняется |
| `available` | `--good` 100%, 2px | `--node-bg` + 8% `--good` | `0 0 24px -8px rgb(var(--good) / 0.45)` | `BranchIcon` в `--parchment`; глиф Sparkles 14px в `--good` | 1 | только `talent-node__pulse`: scale 1 → 1.18, opacity 0.55 → 0, 2400ms ease-in-out infinite, задержка по индексу 120ms |
| `in-progress` | `--brass` 100%, 2px | `--node-bg` + 10% `--brass` | `0 0 24px -8px rgb(var(--brass) / 0.35)` | `BranchIcon` в `--parchment`; глиф FlaskConical 14px в `--brass` | 1 | нет непрерывной анимации; одна прорисовка ring 2 при входе в состояние, 480ms |
| `completed` | `--good` 80%, 2px | `--good` 12% поверх `--node-bg` | постоянный тонкий `0 0 0 1px rgb(var(--good) / 0.25)` | `BranchIcon` в `--parchment`; глиф Check 14px в `--good`, ring 2 сплошной | 1 | нет; статичный финальный кадр |

Пульсация — **только** у `available` и только через CSS `transform`/`opacity` на `talent-node__pulse`. Запрещены JS-тики (`requestAnimationFrame`, `setInterval`), `filter: blur()` и анимация `box-shadow` на узлах. Hover/focus у любого незаблокированного узла: `transform: translateY(-2px)` 160ms ease-out; у `locked` hover не двигает медальон. Переход состояния получает одну анимацию `opacity` 200ms, без перерисовки layout.

## 4. Рёбра и поток энергии

### Решение 3. Ребро как маршрут с направлением и состоянием
<!-- @единица id=решение-3 вид=решение имя="Рёбра несут поток энергии между узлами" -->

Тип кривой — `getBezierPath` (`curvature: 0.25`) вместо `smoothstep`; изогнутый путь читается как маршрут между медальонами и не спорит с шестиугольной геометрией. Кастомный edge рендерит группу с классами `talent-edge` и модификатором, путь — `talent-edge__path` (`stroke-linecap: round`). Градиент задаётся один раз на ветвь в `<defs>`:id `talent-edge-grad-${branch.id}`, stop 0 — `withAlpha(branch.color, 0.25)`, stop 1 — `withAlpha(branch.color, 0.9)`; для `completed` конечный stop — `--good` 0.8. Цвет следует за ветвью, а не за рангом узла.

| Класс | Применяется | Ширина / пунктир | Маркер | Анимация |
|---|---|---|---|---|
| `talent-edge` | базовый слой | 2px (`--talent-edge-width`), сплошной | нет | нет |
| `talent-edge--flow` | target `in-progress` | 2px, `stroke-dasharray: 8 12` | ArrowClosed 12px, цвет ветви 0.9 | `talent-flow`: `stroke-dashoffset` 0 → −20, 1200ms linear infinite; не более 12 одновременных потоков |
| `talent-edge--locked` | target `locked` | 1.5px, `stroke-dasharray: 4 8`, opacity 0.35 | нет | нет |
| `talent-edge--done` | target `completed` | 2.5px, сплошной | Circle 8px, `--good` 0.8 | статичный финальный кадр |
| `talent-edge__path` | сам `<path>` | `stroke: url(#talent-edge-grad-${branch.id})`, round cap | — | одна прорисовка при разблокировке |

Прорисовка после разблокировки: у ребра, чей target перешёл из `locked` в `available`/`in-progress`, выставляется `revealKey`; путь с `pathLength="1"` анимирует `stroke-dashoffset: 1 → 0` за 480ms `cubic-bezier(0.22, 1, 0.36, 1)` один раз. При `prefers-reduced-motion` сразу устанавливается финальное состояние. Повторного проигрывания при выборе узла нет.

## 5. Модалка узла по центру

### Решение 4. Материал узла открывается по центру, а не в правой панели
<!-- @единица id=решение-4 вид=решение имя="Материал узла открывается по центру" -->

`NodePanel` как right-sidebar удаляется из потока: его содержимое (summary, theory, example, practice, resources, notes, quiz, complete/next) переносится в лист по центру. `SkillTreeCanvas` остаётся фоном под затемнением; состояние `selectedNodeId` и `onOpenNode` сохраняются.

| Класс | Роль | Спецификация |
|---|---|---|
| `node-modal` | корень overlay | `position: fixed; inset: 0; display: grid; place-items: center; pointer-events: none` |
| `node-modal__backdrop` | затемнение и blur | dark `rgb(var(--ink-950) / 0.72)`, light `rgb(var(--parchment) / 0.42)`; `backdrop-filter: blur(14px) saturate(120%)`; `pointer-events: auto`; клик закрывает |
| `node-modal__sheet` | лист с материалами | `pointer-events: auto`; `overflow: hidden`; фон `--panel-bg`; border `--line-strong`; `box-shadow: lift`; `__grain` как у levelUpOverlay; прокрутка только внутри `__body` |
| `node-modal__header` | шапка | мини-медальон 48px с `BranchIcon`, заголовок `font-display`, chips тира/XP/статуса, строка-градиент ветви 1px сверху |
| `node-modal__body` | прокручиваемый контент | `overflow-y: auto; overscroll-behavior: contain`; все секции из текущего `NodePanel`; `Markdown` только через существующий санитайзер |
| `node-modal__close` | кнопка закрытия | 40×40, circle, `aria-label={ru.node.close}`, focus-visible ring по brass |
| `node-modal__progress` | подвал-прогресс | полоса 4px с `--good`/`--brass` по состоянию + текст из `ru.node.practiceProgress` и `ru.level.toNext`; при ошибке — `ru.node.error`, код `errors.requestId` отдельной строкой, при отсутствии — «—» |
| `node-modal__next` | переход к следующему узлу | `ru.node.nextNode(title)`, primary по стилю `.btn-primary`, в подвале справа; при отсутствии — `ru.node.noNext` |

Размеры и адаптив:

| Ширина | Лист | Заголовок | Тело | Closing |
|---|---|---|---|---|
| 390px (mobile) | `inset: 0; width: 100vw; height: 100dvh; border-radius: 0`, fullscreen-sheet | padding 16px, `font-display` 22px, safe-area top | padding 16px, sticky footer с `env(safe-area-inset-bottom)` | кнопка 44×44 в шапке |
| 820px (tablet) | `width: min(720px, calc(100vw - 48px)); max-height: min(86dvh, 820px); border-radius: 24px` | padding 20px, 26px | padding 24px | 40×40 |
| 1400px (desktop) | `width: min(880px, calc(100vw - 96px)); max-height: min(84dvh, 900px); border-radius: 28px` | padding 24px, 30px | padding 28px 32px | 40×40 |

Анимации (точные значения):

- backdrop enter: opacity 0 → 1, **220ms** `cubic-bezier(0, 0, 0.2, 1)`; exit: opacity → 0, **180ms** `cubic-bezier(0.4, 0, 1, 1)`.
- sheet enter: opacity 0 → 1, `translateY(24px) scale(0.96)` → `translateY(0) scale(1)`, **420ms** `cubic-bezier(0.22, 1, 0.36, 1)`.
- sheet exit: opacity → 0, `translateY(12px) scale(0.985)`, **240ms** `cubic-bezier(0.4, 0, 1, 1)`.
- crossfade при переходе к следующему узлу: `AnimatePresence mode="wait"`, key = `node.id`; exit **140ms** ease-in (opacity → 0, y → −8), enter **220ms** ease-out (opacity 0 → 1, y 8 → 0); полоса `__progress` сбрасывается и заполняется за 320ms; фокус после enter — на заголовок листа.
- контент секций появляется одним staggered проходом: 6 групп по 40ms, max 240ms, opacity + translateY(8px), только при первом открытии узла.

z-index: header приложения — 40; `node-modal__backdrop` — 55; `node-modal__sheet` — 60; тосты — 70; `levelUpOverlay` — 80 (остаётся выше модалки и не конфликтует с focus trap). При `levelUp` фокус временно переходит в alertdialog, после закрытия возвращается в `__sheet`.

Все видимые строки — из `ru.ts`; новые константы добавляются только туда. Текст ошибки всегда показывает код/идентификатор запроса, чтобы сообщение можно было связать с логами.

## 6. Доступность и движение

- Круглый/шестиугольный узел не получает прямоугольный outline: `.talent-node__medallion:focus-visible { outline: none }`, вместо него `::after` с тем же clip-path, увеличенным на 4px и фоном `--brass`; контур повторяет форму медальона. React Flow-обёртка также сбрасывает прямоугольный outline.
- Узел — кнопка с `aria-label` из `ru.a11y.nodeCard(title, status, xp)`, `aria-describedby` на tooltip только при показе; `role="button"` не дублируется на вложенных элементах.
- Лист: `role="dialog"`, `aria-modal="true"`, `aria-labelledby="node-modal-title"`, `aria-describedby="node-modal-summary"` (при наличии summary). Focus trap на Tab/Shift+Tab внутри `__sheet`; Esc, клик по `__backdrop` и `__close` закрывают; restore focus на медальон-источник (при переходе к следующему узлу — на `__sheet`).
- Блокировка скролла `body` с сохранением прежнего `overflow`; `__body` скроллится независимо и не прокручивает страницу подoverlay.
- Контраст AA проверен по токенам обеих тем (на `--ink-900` dark / light): dark — parchment 15.89, muted 9.44, faint 6.21, brass 10.06, good 10.70; light — parchment 14.50, muted 7.81, faint 4.65, brass 4.75, good 5.07. Минимум 4.5:1 соблюдён; статус всегда дублируется иконкой и подписью, не одним цветом.
- `prefers-reduced-motion: reduce` отключает: пульс `available`, `talent-flow`, прорисовку ребёр, stagger графа и секций, sweep-полосу, все translate/scale модалки (остаётся мгновенная смена opacity), `fitView` duration → 0. Состояния, focus ring, иконки и подписи остаются.
- Все тапы ≥44px; интерактивные элементы доступны с клавиатуры; иконочные кнопки имеют `aria-label`; рядом с ошибкой — код из `errors.requestId`.

## 7. Производительность и бюджет

- Активная ветвь ≤12 узлов: `useTree` проверяет инвариант; если узлов больше, граф показывает первые 12 по `tier`, остальные доступны через `ru.branch.filterAll`, а счётчик «показано из» берётся из `ru.admin.nodes.records(shown, total)`. Одновременно пульсируют ≤12 колец и текут ≤12 рёбер.
- Мемоизация: `TreeNodeCard` — `memo`; `nodeTypes` и `onOpenNode` — стабильные ссылки вне render; `flowNodes`/`flowEdges` — `useMemo` по `nodes`, `progress`, `level`, `branch.id`; стили узла задаются token-переменными один раз, не объектом на каждый frame; зум/пан не вызывают React-рендер узлов.
- `initialWidth: 180`, `initialHeight: 160` — под реальный размер `talent-node`; `fitView` вызывается только при смене `branch.id` (не при выборе узла и не при прогрессе), `padding: 0.22`, `maxZoom: 1.1`, `duration: 400`.
- Режим графа: `nodesDraggable={false}`, `nodesConnectable={false}`, `edgesFocusable={false}`, `zoomOnDoubleClick={false}`, `minZoom={0.5}`, `maxZoom={1.6}`, `onlyRenderVisibleElements` при >60 узлах; на 390px MiniMap скрывается, Controls остаются.
- Бюджет 150 узлов: видимых за кадр ≤30; целевой frame budget 16.7ms, ни одного long task >50ms при открытии ветви; никаких per-node `filter: blur()`, JS-анимаций и подписок на pointermove. Проверка — Performance-запись при открытии ветви на 1400px и 390px в светлой и тёмной темах; фактический рендер и overscroll-тест выполняет developer.

## 8. Передача developer

1. Заменить `TreeNodeCard` на медальон по разделам 2–3, сохранив `TreeNodeData`, `onOpen` и `nodeState()` без изменений.
2. Заменить `smoothstep`-рёбра на кастомный `talent-edge` по разделу 4; `<defs>` с градиентом объявить один раз на ветвь.
3. Переместить содержимое `NodePanel` в `node-modal` по разделу 5; удалить right-sidebar и обновить `ru.branch.focusHint` под центр модалки.
4. Добавить scope-переменные и keyframes в `web/src/styles/index.css`, не трогая общие токены тем.
5. Прогнать: `npm run typecheck --workspace web`, `npm run build --workspace web`, проверку контраста и reduced-motion в обеих темах, 390/820/1400px, фокус/Tab/Esc/restore focus, 150-узловый стресс.

## 9. Готово, когда

- Медальоны шестиугольные, 96 fx, с иконкой ветви по центру, бейджем тира, чипом XP и подписью; четыре состояния различаются обводкой, глифом и свечением; пульс только у `available`.
- Рёбра изогнутые, с градиентом ветви; активные текут, locked пунктирные, завершённые сплошные, разблокированные прорисовываются один раз.
- Материал узла открывается по центру с backdrop-blur, точными таймингами и crossfade; правой панели нет.
- Focus trap, restore focus, Esc/фон/X, block scroll, `aria-modal`, round focus ring и `prefers-reduced-motion` работают; AA в обеих темах.
- fitView только на смену ветви; ≥60fps на 150 узлах; все строки из `ru.ts`.

## Открытые вопросы

Нет. Направление и границы сдвига зафиксированы владельцем в брифе; решения по геометрии, рёбрам, модалке и бюджету зафиксированы выше.
