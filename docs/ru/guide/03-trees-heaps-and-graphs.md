# 3. Деревья, кучи и графы

`jsus-store` предоставляет приоритетные очереди на плоских аренах, префиксные деревья, упорядоченные словари и графы на интрузивных списках смежности — без рекурсивных стеков вызовов и фрагментации памяти мелкими объектами.

---

## Краткая шпаргалка выбора

| Структура | Подмодуль | Внутреннее устройство | Лучше всего подходит для |
| :--- | :--- | :--- | :--- |
| **`BinaryHeap<T>`** | `jsus-store/binary-heap` | Неявный двоичный массив | Стандартных приоритетных очередей, потокового поиска Top-K (`pushPop`, `replace`) |
| **`QuadHeap<T>`** | `jsus-store/quad-heap` | Неявный 4-арный массив | Высоконагруженных куч с вдвое меньшей глубиной ($\log_4 N$) и лучшей локальностью кэша L1 |
| **`IndexedPriorityQueue<K, P>`** | `jsus-store/indexed-priority-queue` | 4-арный SoA + `Map<K, number>` | Адресуемых приоритетных очередей, где приоритеты меняются динамически (`promote`, `pushOrPromote`) |
| **`Trie<V>`** | `jsus-store/trie` | LCRS SoA на типизированных массивах | Посимвольных префиксных деревьев с высоким ветвлением и короткими ключами |
| **`RadixTree<V>`** | `jsus-store/radix-tree` | PATRICIA AoSoA + `Uint16Array` | Сжатых по путям префиксных деревьев для URL, файловых путей и длинных общих префиксов |
| **`BTreeMap<K, V>`** | `jsus-store/btree-map` | Кэш-дружелюбное B-дерево ($t = 8$) | Упорядоченных словарей с преобладанием чтения, сканирования диапазонов и низкими затратами на аллокацию узлов |
| **`RedBlackTreeMap<K, V>`** | `jsus-store/red-black-tree-map` | Плоская 3-массивная арена AoSoA | Упорядоченных словарей с частой записью, строгими границами $O(\log N)$ и $O(1)$ `first`/`last` |
| **`DirectedGraph<K, V, E>`** | `jsus-store/directed-graph` | Интрузивные двусвязные списки AoSoA | DAG-графов зависимостей, конечных автоматов, маршрутизации с обходом входящих и исходящих рёбер |
| **`Graph<K, V, E>`** | `jsus-store/graph` | Интрузивные двусвязные списки AoSoA | Симметричных неориентированных сетей, социальных/mesh-топологий и компонент связности |

---

## Приоритетные очереди и кучи

Все реализации куч по умолчанию работают как **min-heap** с компаратором `defaultComparator`, предоставляют фабрики `.min()` / `.max()` / `.from()` / `.fromMax()` (восходящая построение Флойда `heapify` за $O(N)$), используют оптимизацию `siftDown` с отскоком (Floyd's bounce) для сокращения вызовов компаратора при `pop()`, а также поддерживают как недеструктивный `.iterator()`, так и деструктивный `.drainIterator()`.

### `BinaryHeap<T>` (`jsus-store/binary-heap`) и `QuadHeap<T>` (`jsus-store/quad-heap`)

`BinaryHeap` и `QuadHeap` реализуют единый контракт `IHeap<T>`. `QuadHeap` упаковывает по 4 потомка на узел, вдвое уменьшая высоту дерева ($\log_4 N$) и размещая всех 4 потомков внутри одной кэш-линии процессора — благодаря чему `push` и `heapify` работают заметно быстрее на больших объёмах данных.

```ts
import { QuadHeap } from 'jsus-store/quad-heap';

// Построение max-heap за O(N) методом восходящего heapify
const topScores = QuadHeap.fromMax([15, 42, 8, 95, 23]);
console.log(topScores.peek()); // 95

// pushPop за O(1): вставляет 60 и сразу извлекает максимальный элемент за один проход
const evicted = topScores.pushPop(60);
console.log(evicted);           // 95
console.log(topScores.drain()); // [60, 42, 23, 15, 8]
```

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `peek()` / `unsafePeek()` | $O(1)$ | Возвращает корневой элемент с наивысшим приоритетом без удаления. |
| `push(value)` / `pop()` / `unsafePop()` | $O(\log_d N)$ | Вставляет элемент или извлекает корень ($d=2$ для `BinaryHeap`, $d=4$ для `QuadHeap`). |
| `replace(value)` / `pushPop(value)` | $O(\log_d N)$ / $O(1)$ лучш. | Атомарная замена корня (`pop` + `push` за одно просеивание) или вставка с мгновенным извлечением вершины. |
| `extend(source)` | $O(K \log N)$ или $O(N+K)$ | Транзакционная пакетная вставка с автоматическим откатом при ошибке итерации. |
| `drain()` / `drainIterator()` | $O(N \log_d N)$ | Деструктивно извлекает все элементы в отсортированном порядке приоритетов, сохраняя ёмкость буфера. |

---

### `IndexedPriorityQueue<K, P>` (`jsus-store/indexed-priority-queue`)

Адресуемая 4-арная индексированная приоритетная очередь, связывающая уникальные ключи (`K`, равенство `SameValueZero`) со значениями приоритета (`P`). Объединяет поиск ключа за $O(1)$ (`has`, `get`) с обновлением приоритетов, повышением (`promote`) и произвольным удалением ключей за $O(\log_4 N)$ — идеально для алгоритмов Дейкстры, A* и планировщиков задач.

::: warning Общий мутабельный кортеж `[K, P]` в итераторах записей
Методы `iterator()`, `drainIterator()` и `[Symbol.iterator]()` переиспользуют **один мутабельный кортеж `[K, P]`** внутри общего `IteratorStep`. Используйте `keys()`, `popKey()` или `drainKeys()` для обхода ключей без аллокаций (`0 B/op`).
:::

```ts
import { IndexedPriorityQueue } from 'jsus-store/indexed-priority-queue';

const pq = new IndexedPriorityQueue<string, number>();
pq.push('task-a', 10);
pq.push('task-b', 5);

// Повышаем приоритет 'task-a', только если новое значение строго лучше (< 5)
pq.pushOrPromote('task-a', 2);
pq.pushOrPromote('task-b', 8); // игнорируется (8 > 5)

console.log(pq.peekKey(), pq.peekValue()); // 'task-a', 2
console.log(pq.popKey());                  // 'task-a' (0 B/op, без создания кортежа)
```

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `has(key)` / `get(key)` / `unsafeGet(key)` | $O(1)$ | Проверяет наличие ключа или читает его текущий приоритет. |
| `push(key, priority)` / `update(key, priority)` / `set(key, priority)` | $O(\log_4 N)$ | Только вставка (`push`), только обновление существующего (`update`) или upsert (`set`). |
| `promote(key, priority)` / `pushOrPromote(key, priority)` | $O(\log_4 N)$ | Обновляет `key`, только если `comparator(priority, oldPriority) < 0` (релаксация рёбер за один поиск). |
| `delete(key)` / `popKey()` / `unsafePopKey()` | $O(\log_4 N)$ | Удаляет произвольный ключ или извлекает корневой ключ без аллокации кортежа (`0 B/op`). |
| `updateTopValue(priority)` | $O(1)$ лучш. / $O(\log_4 N)$ | Обновляет приоритет текущего корневого элемента на месте без обращений к хэш-таблице. |

---

## Префиксные деревья (`Trie` и `RadixTree`)

Оба класса — `Trie<V>` (`jsus-store/trie`) и `RadixTree<V>` (`jsus-store/radix-tree`) — реализуют контракт `IPrefixMap<V>`, индексируя ключи по кодовым единицам UTF-16 (`charCodeAt`) в строго возрастающем лексикографическом порядке без рекурсии и без выделения объектов на узел.

* **`Trie<V>`:** арена Structure-of-Arrays по схеме Left-Child Right-Sibling (LCRS). Оптимальна для коротких ключей или плотного посимвольного ветвления.
* **`RadixTree<V>`:** сжатое дерево PATRICIA, хранящее многосимвольные срезы рёбер в плоском `Uint16Array` (`_charPool`) и автоматически объединяющее нетерминальные узлы с одним потомком при `delete()` и `deletePrefix()`. Оптимально для URL, файловых путей и длинных ключей.

```ts
import { RadixTree } from 'jsus-store/radix-tree';

const routes = RadixTree.from<string>([
  ['/api/v1/users', 'usersHandler'],
  ['/api/v1/users/profile', 'profileHandler'],
  ['/api/v1/posts', 'postsHandler'],
]);

// Поиск наидлинейшего префикса за один проход без создания подстрок
console.log(routes.longestPrefixOf('/api/v1/users/42'));      // '/api/v1/users'
console.log(routes.longestPrefixValueOf('/api/v1/users/42')); // 'usersHandler'

// Лексикографический обход по префиксу
for (const key of routes.keysWithPrefix('/api/v1/users')) {
  console.log(key); // '/api/v1/users', '/api/v1/users/profile'
}

// Массовое удаление поддерева с автоматическим сжатием узлов PATRICIA
console.log(routes.deletePrefix('/api/v1/users')); // 2
```

### Общие методы `IPrefixMap<V>`

| Элемент | Описание |
| :--- | :--- |
| `set(key, value)` / `get(key)` / `has(key)` / `delete(key)` | Точная вставка, поиск, проверка наличия и удаление ключа с автоматической очисткой осиротевших узлов. |
| `hasPrefix(prefix)` / `countWithPrefix(prefix)` / `deletePrefix(prefix)` | Проверка существования префикса за $O(\|P\|)$, подсчёт записей в поддереве и массовое удаление поддерева. |
| `longestPrefixOf(input)` / `longestPrefixValueOf(input)` / `shortestPrefixOf(input)` | Поиск самого длинного или самого короткого сохранённого ключа, являющегося префиксом `input` (`longestPrefixValueOf` работает за `0 B/op`). |
| `keysWithPrefix(p)` / `valuesWithPrefix(p)` / `entriesWithPrefix(p)` | Бесстековый лексикографический обход `IForwardIterator` по префиксу `p` (`entriesWithPrefix` переиспользует мутабельный кортеж `[string, V]`). |
| `trim()` / `clear()` / `copyFrom(other)` | Уплотнение внутренних типизированных массивов (`trim`), очистка записей (`clear`) или копирование топологии на месте. |
---

## Упорядоченные словари (`BTreeMap` и `RedBlackTreeMap`)

Оба класса — `BTreeMap<K, V>` (`jsus-store/btree-map`) и `RedBlackTreeMap<K, V>` (`jsus-store/red-black-tree-map`) — реализуют контракт `ISortedMap<K, V>`, поддерживая поиск за $O(\log N)$, запросы ближайших соседей (`floor`, `ceiling`, `lower`, `higher`), извлечение граничных элементов (`pollFirst`, `pollLast`) и двунаправленные итераторы по диапазонам.

* **`BTreeMap<K, V>`:** кэш-дружелюбное B-дерево с фиксированной минимальной степенью $t = 8$ (`minKeys = 7`, `maxKeys = 15`, `maxChildren = 16`). Хранит каждую пару ключ-значение ровно один раз без дублирования маршрутизирующих ключей и не выделяет массивы `children` для листьев. Оптимально для нагрузок с преобладанием чтения и сканирования диапазонов.
* **`RedBlackTreeMap<K, V>`:** плоская 3-массивная арена AoSoA (`_nodes: Int32Array` + `_keys` + `_values`) с кэшированными указателями `_minNode`/`_maxNode` для доступа к `firstKey()`/`lastKey()` за $O(1)$. Оптимально для нагрузок с частой записью и строгими гарантиями балансировки за $O(\log N)$.

::: info Требование компаратора для непримитивных ключей
Для однородных ключей типа `number`, `string` или `bigint` параметр `comparator` необязателен и по умолчанию использует `defaultComparator` (отклоняя `NaN` с `TypeError`). Для **объектов, кортежей или смешанных объединений** TypeScript на этапе компиляции требует явно передать трёхзначный `Comparator<K>`.
:::

::: warning Общий мутабельный кортеж `[K, V]` в итераторах записей
Методы `iterator()`, `bidirIter()`, `reverseIter()`, `entriesRange()` и `[Symbol.iterator]()` переиспользуют **один мутабельный кортеж `[K, V]`** между шагами. Используйте `keys()`, `values()`, `keysRange()` или `valuesRange()` для скалярного обхода без аллокаций (`0 B/op`).
:::

### Пример использования

```ts
import { BTreeMap } from 'jsus-store/btree-map';
import { RedBlackTreeMap } from 'jsus-store/red-black-tree-map';

// Примитивные ключи: компаратор по умолчанию сортирует по возрастанию
const prices = new BTreeMap<number, string>();
prices.set(100, 'Basic').set(250, 'Pro').set(500, 'Enterprise');

// Запросы ближайших соседей за O(log N)
console.log(prices.floorKey(300));   // 250 (наибольший ключ <= 300)
console.log(prices.higherKey(250));  // 500 (наименьший ключ > 250)

// Обратный обход ограниченного диапазона
for (const tier of prices.valuesRange({ from: 100, to: 500, toInclusive: false, reverse: true })) {
  console.log(tier); // 'Pro', 'Basic'
}

// Ключи-объекты или кортежи: компилятор требует явный компаратор
type Point = readonly [number, number];
const grid = new RedBlackTreeMap<Point, string>(
  (a, b) => a[0] - b[0] || a[1] - b[1],
);
grid.set([0, 0], 'Origin');
```

### Общие методы `ISortedMap<K, V>`

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `set(key, value)` / `get(key)` / `has(key)` / `delete(key)` | $O(\log N)$ | Стандартные вставка, обновление, поиск, проверка наличия и удаление по ключу. |
| `firstKey()` / `lastKey()` / `firstEntry()` / `lastEntry()` | $O(1)$ RB / $O(\log N)$ BTree | Минимальный и максимальный ключ или новый кортеж `[K, V]` (`undefined`, если пусто). |
| `pollFirst()` / `pollLast()` | $O(\log N)$ | Удаляет и возвращает наименьшую или наибольшую запись `[K, V]`. |
| `floorKey(k)` / `ceilingKey(k)` / `floorEntry(k)` / `ceilingEntry(k)` | $O(\log N)$ | Наибольший ключ `<= k` (`floor`) или наименьший ключ `>= k` (`ceiling`). |
| `lowerKey(k)` / `higherKey(k)` / `lowerEntry(k)` / `higherEntry(k)` | $O(\log N)$ | Наибольший ключ `< k` (`lower`) или наименьший ключ `> k` (`higher`). |
| `entriesRange(opts?)` / `keysRange(opts?)` / `valuesRange(opts?)` | $O(\log N)$ поиск границ | Ограниченный двунаправленный итератор с параметрами `{ from?, to?, fromInclusive?, toInclusive?, reverse? }`. |
| `trim()` / `clear()` / `copyFrom(other)` | $O(N)$ | Уплотнение арен узлов (`trim`), очистка записей или копирование структуры на месте. |
---

## Графы (`DirectedGraph` и `Graph`)

`DirectedGraph<K, V, E>` (`jsus-store/directed-graph`) и `Graph<K, V, E>` (`jsus-store/graph`) хранят вершины и рёбра в кэш-локальных пулах `Int32Array` (AoSoA + SoA) с интрузивными двусвязными списками смежности.

* **Ленивая аллокация полезных нагрузок:** массивы `_values` и `_edgeData` остаются `null` до записи первого не-`undefined` значения, поэтому невзвешенные графы без данных на вершинах не тратят лишнюю память.
* **Интрузивные двусвязные списки смежности:** удаление вершины выполняется за $O(\text{degree})$, а `hasEdge(u, v)` / `getEdge(u, v)` сканируют меньший список смежности за $O(\min(\text{deg}(u), \text{deg}(v)))$.
* **Итераторы окрестностей без аллокаций:** `vertices()`, `neighbors(k)`, `outNeighbors(k)`, `inNeighbors(k)`, `sources()` и `sinks()` работают с расходом `0 B/op`. Кортежные итераторы (`vertexEntries()`, `edges()`, `incidentEdges()`, `outEdges()`, `inEdges()`) переиспользуют общий мутабельный кортеж на каждом шаге.

```ts
import { DirectedGraph } from 'jsus-store/directed-graph';

const dag = new DirectedGraph<string, void, number>();
dag.addEdge('build', 'test', 2);
dag.addEdge('test', 'package', 1);
dag.addEdge('build', 'lint', 1);

console.log(dag.inDegree('build'));  // 0 (вершина-источник)
console.log(dag.outDegree('build')); // 2
console.log(dag.getEdge('build', 'test')); // 2

// Транспонирование (разворот всех рёбер) за O(V + E) без мутации исходного графа
const reversed = dag.transpose();
console.log(reversed.hasEdge('test', 'build')); // true
```

### Общий API графов

| Элемент | Применимо к | Описание |
| :--- | :--- | :--- |
| `addVertex(k, v?)` / `setVertex(k, v)` / `removeVertex(k)` | Оба | Вставка без перезаписи (`addVertex`), upsert (`setVertex`) или удаление вершины и всех инцидентных рёбер за $O(\text{deg})$. |
| `addEdge(u, v, e?)` / `setEdge(u, v, e)` / `removeEdge(u, v)` | Оба | Автоматически создаёт отсутствующие вершины; `addEdge` сохраняет существующий вес/данные ребра, `setEdge` перезаписывает. |
| `hasVertex(k)` / `getVertex(k)` / `hasEdge(u, v)` / `getEdge(u, v)` | Оба | Поиск вершины за $O(1)$ и поиск ребра за $O(\min(\text{deg}(u), \text{deg}(v)))$. |
| `degree(k)` / `inDegree(k)` / `outDegree(k)` | Оба / `DirectedGraph` | Степени вершины (`inDegree` и `outDegree` доступны только у `DirectedGraph`). |
| `neighbors(k)` / `outNeighbors(k)` / `inNeighbors(k)` | Оба / `DirectedGraph` | Переиспользуемый `IForwardIterator<K>` без аллокаций (`0 B/op`) по смежным вершинам. |
| `sources()` / `sinks()` / `transpose()` | `DirectedGraph` | Обход вершин с `inDegree === 0` или `outDegree === 0`, а также создание транспонированной копии графа. |
| `trim()` / `ensureCapacity(v, e?)` / `copyFrom(other)` | Оба | Уплотнение свободных слотов, предварительное выделение пулов или копирование топологии на месте. |

---

## Алгоритмы на графах (`jsus-store/graph-algorithms`)

Все алгоритмы принимают любой `IReadonlyGraph<K, V, E>` (как `DirectedGraph`, так и `Graph`), работают на плотных рабочих буферах `Int32Array` / `Float64Array` без рекурсии и поддерживают фильтрацию рёбер (`canTraverse`) и выбор направления обхода (`direction: 'out' | 'in'` для ориентированных графов).

### Обход и поиск кратчайших путей

```ts
import { DirectedGraph } from 'jsus-store/directed-graph';
import {
  aStar,
  bfsIter,
  dijkstra,
  findCycle,
  shortestPath,
  topologicalSort,
} from 'jsus-store/graph-algorithms';

const network = new DirectedGraph<string, void, number>();
network.setEdge('A', 'B', 4).setEdge('A', 'C', 2).setEdge('C', 'B', 1).setEdge('B', 'D', 5);

// 1. Ленивый итератор BFS с отсечением ветвей (prune) и отслеживанием глубины
const bfs = bfsIter(network, 'A', { maxDepth: 2 });
for (const vertex of bfs) {
  if (vertex === 'C') {
    bfs.prune(); // не раскрывать соседей вершины 'C'
  }
}

// 2. Невзвешенный кратчайший путь (минимум переходов)
console.log(shortestPath(network, 'A', 'D')); // ['A', 'B', 'D']

// 3. Взвешенный кратчайший путь (Дейкстра и A*)
console.log(dijkstra(network, 'A', 'D')); // { path: ['A', 'C', 'B', 'D'], distance: 8 }
console.log(
  aStar(network, 'A', 'D', {
    heuristic: (curr, target) => (curr === target ? 0 : 1),
  }),
);

// 4. Поиск циклов и топологическая сортировка Кана
console.log(findCycle(network));       // undefined (граф ацикличен)
console.log(topologicalSort(network)); // ['A', 'C', 'B', 'D']
```

### Справочник алгоритмов

| Функция | Сложность | Описание |
| :--- | :--- | :--- |
| `bfsIter(graph, start, opts?)` | $O(V + E)$ | Переиспользуемый `IGraphTraversalIterator<K>` со свойством `.depth` и методом `.prune()` для отсечения поддеревьев. |
| `dfsIter(graph, start, opts?)` | $O(V + E)$ | Бесстековый итеративный прямой DFS (стеки на `Int32Array`) со свойством `.depth` и методом `.prune()`. |
| `shortestPath(graph, src, dst, opts?)` | $O(V + E)$ | Невзвешенный кратчайший путь (`K[] \| undefined`) с ранним выходом при достижении `dst`. |
| `dijkstra(graph, src, dst, opts?)` | $O((V + E) \log_4 V)$ | Взвешенный кратчайший путь (`{ path, distance } \| undefined`) на плотной 4-арной куче с ранним выходом. |
| `dijkstraAll(graph, src, opts?)` | $O((V + E) \log_4 V)$ | Дерево кратчайших путей от одного источника, возвращающее `{ distances, parents, pathTo(target) }`. |
| `aStar(graph, src, dst, opts)` | $O((V + E) \log_4 V)$ | Эвристический поиск пути (`options.heuristic` обязателен; поддерживает даже непоследовательные допустимые эвристики). |
| `topologicalSort(directedGraph)` | $O(V + E)$ | Итеративная топологическая сортировка Кана (`K[] \| undefined`; возвращает `undefined` при наличии цикла). |
| `hasCycle(graph)` / `findCycle(graph)` | $O(V + E\alpha(V))$ / $O(V + E)$ | Проверка наличия циклов (`boolean`) или извлечение замкнутого цикла `[v0, v1, ..., v0]`. |

