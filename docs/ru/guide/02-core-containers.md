# 2. Базовые контейнеры

`jsus-store` предоставляет готовые к замене, работающие без лишних аллокаций аналоги стандартных линейных и ассоциативных коллекций, а также плотные структуры на типизированных массивах для флагов и классов эквивалентности. Каждый контейнер поддерживает пакетное наполнение `IExtendable<T>`, ленивые пайплайны (`.map()`, `.filter()`, `.slice()`) и итераторы без аллокаций.

---

## Краткая шпаргалка выбора

| Контейнер | Подмодуль | Внутреннее хранилище | Ключевые преимущества и сложность |
| :--- | :--- | :--- | :--- |
| **`StdArray<T>`** | `jsus-store/array` | Непрерывный JS-массив | Произвольный доступ за $O(1)$, отрицательные индексы (`at(-1)`), быстрые `unsafeAt`/`unsafeSet`, ленивые срезы за $O(1)$ |
| **`StdRingDeque<T>`** | `jsus-store/ring-queue` | Кольцевой буфер (степень двойки) | $O(1)$ `pushFront` / `pushBack` / `popFront` / `popBack`, лимит `maxCapacity`, режим перезаписи кольца, циклические сдвиги за $O(1)$ |
| **Итераторы строк** | `jsus-store/string` | Нативная `string` | $O(1)$ UTF-16 `RandomAccess` и двунаправленный обход кодовых точек Unicode / суррогатных пар без выделения массивов символов |
| **`StdMap<K, V>`** | `jsus-store/map` | `Map` + двусвязный список | Поиск за $O(1)$, `popFront`/`popBack` за $O(1)$, перестановка `moveToFront`/`moveToBack` за $O(1)$, двунаправленная итерация |
| **`StdSet<T>`** | `jsus-store/set` | `Map` + двусвязный список | Проверка вхождения за $O(1)$, вытеснение/перестановка краёв за $O(1)$, полная алгебра множеств (`union`, `intersection`, `difference`, `symmetricDifference`) |
| **`BiMap<K, V>`** | `jsus-store/bi-map` | Два `Map` + пул узлов | Строгая биекция 1:1, $O(1)$ `get(k)` и `getKey(v)`, живое кэшированное представление `.inverse`, транзакционный `extend()` |
| **`MultiMap<K, V>`** | `jsus-store/multi-map` | `Map` + интрузивные бакеты | Упорядоченное отображение «один-ко-многим» (`K -> Set<V>`), ленивое хэширование бакетов, инвариант непустых бакетов, атомарный `replace()` |
| **`BitSet`** | `jsus-store/bit-set` | `Uint32Array` | 32 флага на машинное слово, SWAR `popCount`, пословная алгебра множеств, сканирование битов `nextSetBit` / `prevSetBit` |
| **`DisjointSet`** | `jsus-store/disjoint-set` | Единый `Int32Array` | Объединение по размеру + итеративное сжатие путей за $O(m \cdot \alpha(n))$, ноль объектов в куче на элемент |

---

## `StdArray<T>` (`jsus-store/array`)

Динамический непрерывный массив с поддержкой отрицательных индексов, методами доступа без проверок границ для горячих путей (`unsafeAt`, `unsafeSet`) и ленивыми пайплайнами произвольного доступа.

### Пример использования

```ts
import { StdArray } from 'jsus-store/array';

const items = StdArray.of(10, 20, 30, 40, 50);

// Поддержка отрицательных индексов и доступ к границам за O(1)
console.log(items.front);  // 10
console.log(items.at(-2)); // 40

// Усечение за O(1) без образования разреженных дыр (sparse holes)
items.truncate(4); // [10, 20, 30, 40]
// Ленивый срез без копирования + map сохраняют произвольный доступ за O(1)
const doubled = items.slice(1, 3).map((x) => x * 2).toArray();
console.log(doubled); // [40, 60]
```

### Основные методы

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `StdArray.from(iterable, mapFn?)` / `StdArray.of(...items)` | $O(N)$ | Статические фабрики; также доступны гарды `StdArray.isStdArray(v)` и `StdArray.isNullOrEmpty(v)`. |
| `at(index)` / `front` / `back` | $O(1)$ | Безопасное чтение с поддержкой отрицательных индексов (`at(-1)` возвращает последний элемент). |
| `unsafeAt(index)` / `unsafeSet(index, val)` | $O(1)$ | Чтение/запись на горячем пути без проверки границ (`0 <= index < length`; `unsafeSet(length, val)` добавляет в конец). |
| `push(...items)` / `pop()` / `truncate(len)` | $O(1)$ аморт. | Вставка/удаление в хвост и сжатие за $O(1)$ без разреженных дыр в массиве. |
| `insert(index, item)` / `erase(index)` | $O(N)$ | Позиционная вставка и удаление (`erase(length - 1)` выполняется за $O(1)$). |
| `randomAccess()` / `reverseIter()` | $O(1)$ | Возвращают `IRandomAccessIterator<T>` с поддержкой `seek(index)` и `reset()`. |

---

## `StdRingDeque<T>` (`jsus-store/ring-queue`)

Кольцевой буфер, реализующий одновременно контракты FIFO-очереди (`IStdRingQueue<T>`) и двусторонней очереди (`IStdRingDeque<T>`). Ёмкость всегда округляется вверх до степени двойки для быстрой битовой адресации (`index & _mask`), а ограниченный режим (`maxCapacity`) поддерживает как контроль переполнения (`tryPushBack`), так и режим перезаписи кольца (`pushBackOverwrite`).

### Пример использования

```ts
import { StdRingDeque } from 'jsus-store/ring-queue';

// Скользящий буфер телеметрии фиксированной ёмкости (при переполнении перезаписывает старейший элемент)
const ring = new StdRingDeque<number>({ initialCapacity: 4, maxCapacity: 3 });

ring.pushBackOverwrite(1).pushBackOverwrite(2).pushBackOverwrite(3);
console.log(ring.isFull); // true

ring.pushBackOverwrite(4); // вытесняет 1
console.log(ring.toArray()); // [2, 3, 4]
// Двусторонние операции за O(1) и циклический сдвиг на месте
ring.rotateLeft(1);
console.log(ring.front, ring.back); // 3, 2
```

### Основные методы

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `new StdRingDeque(options?)` | $O(1)$ | Принимает `{ initialCapacity?, maxCapacity? }` (`maxCapacity` по умолчанию `Infinity`). |
| `pushBack(...items)` / `pushFront(...items)` | $O(1)$ аморт. | Добавляет элементы в хвост или голову; выбрасывает `RangeError` при превышении `maxCapacity`. |
| `tryPushBack(item)` / `tryPushFront(item)` | $O(1)$ | Вставка без исключений; возвращает `false`, если `isFull === true`. |
| `pushBackOverwrite(item)` / `pushFrontOverwrite(item)` | $O(1)$ | Запись в кольцо с вытеснением `front` (или `back`) при достижении `maxCapacity`. |
| `popFront()` / `popBack()` | $O(1)$ | Извлекает и возвращает старейший или новейший элемент (`undefined`, если буфер пуст). |
| `rotateLeft(k)` / `rotateRight(k)` | $O(1)$ полный / $O(\min(k, N-k))$ | Циклически сдвигает порядок элементов на месте без выделения временных массивов. |
| `reserve(n)` / `shrinkToFit()` / `makeContiguous()` | $O(N)$ | Явное управление ёмкостью буфера и выравнивание `front` по физическому индексу `0`. |

---

## Итераторы строк (`jsus-store/string`)

Обычный цикл `for (const ch of str)` выделяет новый объект итератора и односимвольные строки на каждом проходе. Модуль `jsus-store/string` предоставляет четыре переиспользуемых итератора без аллокаций с методом `reset(newSource?)`, позволяющим сканировать тысячи строк одним экземпляром с расходом `0 B/op`:

| Класс итератора | Уровень (`IteratorKind`) | Возвращает | Обработка суррогатных пар |
| :--- | :--- | :--- | :--- |
| `StringUtf16RandomAccessIterator` | `RandomAccess` (`direction = 1`) | Кодовую единицу UTF-16 (`string`) | Сырые единицы UTF-16; поддерживает $O(1)$ `seek(index)` |
| `StringUtf16ReverseIterator` | `RandomAccess` (`direction = -1`) | Кодовую единицу UTF-16 (`string`) | Обратный обход единиц UTF-16; поддерживает $O(1)$ `seek(index)` |
| `StringUnicodeCharIterator` | `Bidirectional` | Полный символ (`string`, 1–2 единицы UTF-16) | Сохраняет эмодзи и суррогатные пары целыми при движении как вперёд (`next`), так и назад (`prev`) |
| `StringUnicodeCodePointIterator` | `Bidirectional` | Числовую кодовую точку (`number`, `0..0x10FFFF`) | Декодирует суррогатные пары в скалярные кодовые точки без создания строк |

```ts
import { StringUnicodeCodePointIterator } from 'jsus-store/string';

const scanner = new StringUnicodeCodePointIterator('🚀JS');
for (const cp of scanner) {
  console.log(cp.toString(16)); // '1f680', '4a', '53'
}

// Переиспользуем тот же экземпляр итератора на новой строке с нулём аллокаций
scanner.reset('🔥TS');
console.log(scanner.next().value?.toString(16)); // '1f525'
```
---

## `StdMap<K, V>` (`jsus-store/map`) и `StdSet<T>` (`jsus-store/set`)

`StdMap` и `StdSet` объединяют нативный `Map` движка V8 с мономорфным двусвязным списком (`ICollectionNode`). В отличие от стандартных `Map` и `Set`, они обеспечивают доступ за $O(1)$ к обоим концам (`front` / `back`), вытеснение с границ за $O(1)$ (`popFront` / `popBack`), перестановку узлов за $O(1)$ (`moveToFront` / `moveToBack`) и двунаправленные ленивые пайплайны.

::: warning Общий мутабельный кортеж `[K, V]` в итераторах записей `StdMap`
Методы `StdMap.prototype.bidirIter()`, `reverseIter()` и `[Symbol.iterator]()` переиспользуют **одну и ту же мутабельную пару `[K, V]`** внутри общего объекта `IteratorStep` на каждом шаге. Если вам нужно сохранить записи между итерациями, сразу деструктурируйте `[k, v]` или вызовите `.toArray()`.
:::

### Пример использования

```ts
import { StdMap } from 'jsus-store/map';
import { StdSet } from 'jsus-store/set';

// StdMap: перестановка за O(1) и чтение краёв без аллокации кортежей
const sessions = new StdMap<string, number>([
  ['alice', 100],
  ['bob', 200],
  ['carol', 300],
]);

sessions.moveToFront('carol');
console.log(sessions.frontKey, sessions.frontValue); // 'carol', 300
console.log(sessions.popBack()); // ['bob', 200]

// StdSet: порядок за O(1) + полная алгебра множеств
const active = StdSet.of('read', 'write', 'admin');
const allowed = StdSet.of('read', 'admin', 'audit');

console.log(active.intersection(allowed).toArray()); // ['read', 'admin']
console.log(active.difference(allowed).toArray());   // ['write']
```

### Основные методы

| Элемент | Применимо к | Сложность | Описание |
| :--- | :--- | :--- | :--- |
| `front` / `back` / `popFront()` / `popBack()` | Оба | $O(1)$ | Чтение или извлечение старейшего (`front`) либо новейшего (`back`) элемента/записи. |
| `frontKey` / `frontValue` / `backKey` / `backValue` | `StdMap` | $O(1)$ | Доступ без аллокаций к граничным ключам и значениям без создания кортежей `[K, V]`. |
| `moveToFront(key)` / `moveToBack(key)` | Оба | $O(1)$ | Перепривязывает существующий узел в голову или хвост списка без изменения хэш-таблицы. |
| `bidirIter()` / `reverseIter()` / `keys()` / `values()` | Оба | $O(1)$ иниц. | Двунаправленные итераторы `IBidirectionalIterator` без аллокаций (`StdMap` также предоставляет `reverseKeys()` и `reverseValues()`). |
| `union` / `intersection` / `difference` / `symmetricDifference` | `StdSet` | $O(N + M)$ | Возвращают новый `StdSet` с сохранением порядка вставки; также доступны `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`. |

---

## `BiMap<K, V>` (`jsus-store/bi-map`)

Двунаправленный ассоциативный словарь с сохранением порядка вставки, поддерживающий **строгую биекцию 1:1** между уникальными ключами (`K`) и уникальными значениями (`V`) по семантике равенства `SameValueZero`. Построен на двух нативных индексах `Map` и двусвязном списке с пулом узлов для поиска в обе стороны за $O(1)$.

### Ключевые гарантии
* **Строгий инвариант 1:1 при `set(k, v)`:** если значение `v` уже привязано к другому ключу `k2`, вызов `set(k, v)` автоматически вытеснит пару `(k2, v)`, чтобы два ключа никогда не делили одно значение. Используйте `trySet(k, v)`, если при коллизии нужно отклонить вставку без вытеснения.
* **Живое кэшированное представление `.inverse`:** обращение к `biMap.inverse` возвращает живой экземпляр `IBiMap<V, K>`, разделяющий те же индексы и связный список (`biMap.inverse.inverse === biMap`). Изменения с любой стороны мгновенно отражаются на другой.
* **Транзакционный `extend(source)`:** если `source` выбросит исключение посреди итерации, все добавленные пары и все вытесненные конфликтующие пары (вместе с их позициями в списке) будут атомарно восстановлены.

```ts
import { BiMap } from 'jsus-store/bi-map';

const statusCodes = BiMap.of<number, string>(
  [200, 'OK'],
  [404, 'Not Found'],
);

console.log(statusCodes.get(200));            // 'OK'
console.log(statusCodes.getKey('Not Found')); // 404

// Живое обратное представление разделяет внутреннее хранилище
statusCodes.inverse.set('Created', 201);
console.log(statusCodes.get(201)); // 'Created'

// Вставка без вытеснения при коллизии
console.log(statusCodes.trySet(500, 'OK')); // false ('OK' уже занято ключом 200)
```

---

## `MultiMap<K, V>` (`jsus-store/multi-map`)

Упорядоченный по вставке, иерархически сгруппированный контейнер «один-ко-многим» (`K -> Set<V>`) по равенству `SameValueZero` для ключей и значений. Ключи упорядочены по первой вставке, а уникальные значения внутри каждого ключа — по порядку их добавления.

### Ключевые гарантии
* **Инвариант непустых бакетов:** ключ существует в `MultiMap` тогда и только тогда, когда с ним связано хотя бы одно значение (`keyCount` всегда отражает число активных непустых ключей). Удаление последнего значения автоматически удаляет ключ и возвращает его бакет во внутренний пул `freeList`.
* **Ленивое хэширование на уровне бакета:** бакеты с одним значением не выделяют внутренний `Map`; хэш-индекс внутри бакета создаётся лениво только тогда, когда у ключа появляется `>= 2` значений.
* **Атомарный `replace(key, values)` и транзакционный `extend(source)`:** обе операции полностью сохраняют исходное состояние при исключении во время итерации, а `replace(key, this.values(key))` безопасен при чтении из самого себя.

```ts
import { MultiMap } from 'jsus-store/multi-map';

const tags = new MultiMap<string, string>();
tags.set('post-1', 'ts').set('post-1', 'perf').set('post-2', 'ts');

console.log(tags.size);            // 3 (всего пар)
console.log(tags.keyCount);        // 2 (уникальных ключей)
console.log(tags.count('post-1')); // 2
console.log(tags.first('post-1'), tags.last('post-1')); // 'ts', 'perf'

// Итерация по значениям одного ключа или плоский обход всех значений без аллокации кортежей
for (const val of tags.values('post-1')) {
  console.log(val); // 'ts', 'perf'
}

// Удаление последнего значения автоматически удаляет ключ
tags.delete('post-2', 'ts');
console.log(tags.hasKey('post-2')); // false
```

---

## `BitSet` (`jsus-store/bit-set`)

Плотный динамический битовый набор над 30-битными SMI-индексами (`0 .. 0x3fffffff`), построенный на `Uint32Array` (32 флага на машинное слово). Спроектирован для высокоскоростного отслеживания флагов, фильтров, масок посещённых вершин графа и пословной алгебры множеств.

### Ключевые особенности
* **Пословный параллелизм и SWAR Popcount:** операции над множествами (`union`, `intersection`, `difference`, `symmetricDifference` и их `*InPlace`-варианты) обрабатывают по 32 бита за раз. Точечные обновления поддерживают `size` за $O(1)$, а массовые операции по диапазонам или словам вычисляют `size` лениво с помощью побитового подсчёта SWAR.
* **Инвариант чистого хвоста (Clean-Tail):** отслеживает `usedWordCount` до старшего ненулевого 32-битного слова, поэтому хвостовые нулевые слова никогда не сканируются при обходе или сравнении.
* **Гибридная реактивность:** однобитовые мутаторы (`add`, `delete`, `set`, `toggle`, `clear`) возвращают `boolean`, сигнализируя об изменении состояния; текучие обёртки `*Chain` (`addChain`, `deleteChain`, `setChain`, `toggleChain`, `clearChain`) возвращают `this`.

```ts
import { BitSet } from 'jsus-store/bit-set';

const permissions = BitSet.of(1, 4, 16, 64);
const required = new BitSet().setRange(0, 5); // биты 0..4

console.log(permissions.size);                     // 4
console.log(permissions.nextSetBit(2));            // 4
console.log(permissions.intersectCount(required)); // 2 (биты 1 и 4, ноль аллокаций)

// Пословное объединение на месте
permissions.unionInPlace(required);
console.log(permissions.countRange(0, 10));        // 5
```

### Основные методы

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `add(i)` / `delete(i)` / `set(i, v)` / `toggle(i)` | $O(1)$ | Изменяют бит `i` и возвращают `boolean` (`toggle` возвращает новое состояние бита; `*Chain`-варианты возвращают `this`). |
| `unsafeHas(i)` / `unsafeAdd(i)` / `unsafeDelete(i)` | $O(1)$ | Быстрые битовые операции без проверки границ и расширения буфера. |
| `firstSetBit()` / `lastSetBit()` | $O(W)$ | Индекс младшего или старшего установленного бита (`-1`, если набор пуст), где $W = \text{usedWordCount}$. |
| `nextSetBit(from, end?)` / `prevSetBit(from, start?)` | $O(W)$ | Пословное сканирование установленных битов (также доступны `nextClearBit` / `prevClearBit`). |
| `setRange(from, to)` / `clearRange(from, to)` / `flipRange(from, to)` | $O(W)$ | Массовое изменение полуинтервала `[from, to)` (`countRange(from, to)` подсчитывает единичные биты без аллокаций). |
| `unionInPlace` / `intersectInPlace` / `differenceInPlace` / `symmetricDifferenceInPlace` | $O(W)$ | Пословная алгебра множеств на месте без аллокаций (немутирующие `union`, `intersection` и др. возвращают новый `BitSet`). |
| `iterator()` / `rangeIterator(from, to)` / `bitsIterator(len?)` | $O(1)$ иниц. | Двунаправленные итераторы без аллокаций по индексам установленных битов, а также `RandomAccess`-итераторы булевых флагов на `[0, len)`. |

---

## `DisjointSet` (`jsus-store/disjoint-set`)

Плотная система непересекающихся множеств (СНМ / Union-Find) над неотрицательными 30-битными SMI-индексами `[0, size)`. Кодирует как ссылки на родителей (`>= 0`), так и отрицательные размеры компонент связности (`< 0`) внутри одного плоского буфера `Int32Array` — без объектов в куче на каждый элемент и без рекурсии.

### Ключевые особенности
* **Почти константная амортизированная сложность:** сочетает **объединение по размеру (union-by-size)** с **итеративным однопроходным делением путей пополам (path halving)**, обеспечивая сложность $O(m \cdot \alpha(n))$ на $m$ операциях.
* **Транзакционные массовые обновления:** `unionAll(elements)` и `extend(edges)` автоматически откатывают частичные слияния, если итерация прервётся исключением или встретит индекс вне границ.
* **Итераторы корней и компонент без аллокаций:** `roots()` и `members(element)` перебирают канонические корни или участников компоненты без выделения промежуточных массивов, завершая обход сразу после посещения всех `components` или `setSize` элементов.

```ts
import { DisjointSet } from 'jsus-store/disjoint-set';

// Создаём лес из 6 вершин и атомарно применяем список рёбер
const dsu = DisjointSet.fromEdges(6, [,
 ,
 ,
]);

console.log(dsu.components);      // 3 ({0,1,2}, {3,4}, {5})
console.log(dsu.connected(0, 2)); // true
console.log(dsu.setSize(0));      // 3

// Обход участников компоненты без аллокаций
for (const member of dsu.members(2)) {
  console.log(member); // 0, 1, 2
}

// Сброс всех элементов обратно в изолированные синглтоны с сохранением буфера Int32Array
dsu.reset();
console.log(dsu.components); // 6
```

### Основные методы

| Элемент | Сложность | Описание |
| :--- | :--- | :--- |
| `new DisjointSet(initialSize?)` / `DisjointSet.fromEdges(size, edges)` | $O(N)$ / $O(N + E\alpha(N))$ | Создаёт изолированные синглтоны `[0, size)` или строит структуру напрямую из списка рёбер. |
| `find(x)` / `connected(a, b)` / `setSize(x)` / `isRoot(x)` | $O(\alpha(N))$ аморт. | Поиск корня с итеративным сжатием пути, проверка связности, размер компоненты и проверка корня (`unsafe*`-варианты пропускают проверку границ). |
| `union(a, b)` / `unionAll(elements)` / `extend(edges)` | $O(\alpha(N))$ аморт. | Объединение компонент по размеру (`*Chain`-варианты возвращают `this`; `unionAll` и `extend` атомарны с откатом). |
| `makeSet()` / `grow(count)` | $O(1)$ аморт. / $O(K)$ | Динамически добавляет новые изолированные элементы вплоть до `0x3fffffff`. |
| `reset()` / `clear()` | $O(N)$ / $O(1)$ | `reset()` разбивает все элементы обратно на синглтоны, сохраняя `size`; `clear()` обнуляет `size = 0`, сохраняя выделенный `Int32Array`. |
| `roots()` / `members(x)` / `toGroups()` / `toComponent(x)` | $O(N)$ | Двунаправленные итераторы без аллокаций (включая `reverseRoots` / `reverseMembers`) или материализация в массивы. |

