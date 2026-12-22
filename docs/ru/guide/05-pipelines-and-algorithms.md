# 5. Ленивые пайплайны, комбинаторы, сортировки и бинарный поиск

`jsus-store` заменяет жадные цепочки методов массивов (`.map().filter().slice()`, выделяющие новый массив на каждом шаге) на **иммутабельные, переиспользуемые чертежи ленивых пайплайнов** (`StdLazyPipeline`), которые вертикально объединяют операции в один проход — в дополнение к потоковым комбинаторам без аллокаций, бинарному поиску и алгоритмам порядковых статистик на месте.

---

## Ленивые пайплайны вычислений (`jsus-store/pipeline`)

`ILazyPipeline<T, ItType>` — это неизменяемый рецепт операторов (`map`, `filter`, `take`, `skip`). Вызов `.map()` или `.filter()` лишь добавляет мономорфный дескриптор `OperatorNode`, не затрагивая исходные данные. Выполнение начинается только при вызове терминального метода (`.forEach()`, `.reduce()`, `.find()`, `.collect()`, `[Symbol.iterator]()`) или `.iterator()`.

### Автоматическое сохранение возможностей (`IteratorKind`)

На этапе создания итератора `StdLazyPipeline` анализирует как уровень `IteratorKind` источника, так и цепочку операторов, выбирая самую быструю мономорфную стратегию исполнения:

| Цепочка операторов | Возможности источника | Выбранный итератор | Поведение при выполнении |
| :--- | :--- | :--- | :--- |
| Без фильтрации (`map`, `take`, `skip`, `slice`, `paginate`, `tap`) | `RandomAccess` (`StdArray`, `StdRingDeque`, `T[]`) | `PipelineRandomAccessIterator` | Сворачивает `skip`/`take` в виртуальное окно `[start, end)`; поддерживает переход `seek(index)` за $O(1)$ и обратный шаг |
| Без фильтрации (`map`, `take`, `skip`, `slice`, `paginate`, `tap`) | `Bidirectional` (`StdMap`, `StdSet`, `BTreeMap`, `RedBlackTreeMap`, кэши) | `PipelineBidirectionalIterator` | Сворачивает `skip`/`take` в `[start, end)`; поддерживает ленивый шаг вперёд `next()` и назад `prev()` |
| Содержит `filter` (или источник только forward) | Любой | `PipelineForwardIterator` | Однопроходное прямое выполнение со счётчиками раннего завершения `take` |

### Пример использования

```ts
import { StdArray } from 'jsus-store/array';
import { toLazyPipeline } from 'jsus-store/combinators';

// 1. Запуск напрямую от любого контейнера jsus-store или обёртка над нативным массивом
const numbers = StdArray.of(10, 20, 30, 40, 50, 60);

// Пайплайн без фильтрации сохраняет RandomAccess: переход seek() по логическому индексу за O(1)!
const windowPipeline = toLazyPipeline(numbers)
  .skip(1)          // виртуальное окно начинается с 20
  .take(4)          // виртуальное окно
  .map((x) => x * 10);

const it = windowPipeline.iterator();
it.seek(2);
console.log(it.next().value); // 400 (мгновенный прыжок к 40 * 10 за O(1)!)

// 2. Обёртка над нативными JS-массивами или Iterable через toLazyPipeline([1, 2, 3, 4, 5])
const firstEvenSquare = toLazyPipeline([1, 2, 3, 4, 5])
  .filter((n) => n % 2 === 0)
  .map((n) => n * n)
  .find((sq) => sq > 10);

console.log(firstEvenSquare); // 16 (короткое замыкание; элемент 5 даже не обрабатывался)
```

### Операторы пайплайна и терминальные методы

| Категория | Методы | Описание |
| :--- | :--- | :--- |
| **Преобразование и фильтрация** | `map(fn)`, `filter(pred)` | `map` сохраняет `ItType`; `filter` поддерживает тайпгарды TypeScript и понижает возможности до `IForwardIterator`. |
| **Окна** | `take(n)`, `skip(n)` | Последовательные вызовы `skip`/`take` сворачиваются в единый виртуальный диапазон `[start, end)` на цепочках без фильтров. |
| **Терминалы с коротким замыканием** | `find(pred)`, `some(pred)`, `every(pred)` | Немедленно прекращают чтение источника при первом совпадении или несовпадении. |
| **Терминалы свёртки** | `forEach(fn)`, `reduce(fn, init?)`, `count(pred?)` | Однопроходное потребление (`reduce` без `init` выбрасывает `TypeError` на пустом пайплайне). |
| **Материализация** | `collect(ContainerCtor)`, `iterator()`, `[Symbol.iterator]()` | Материализует данные в любой контейнер `IExtendable<T>` (`collect(StdArray)`, `collect(StdSet)`) или создаёт переиспользуемый итератор. |

---

## Потоковые комбинаторы (`jsus-store/combinators`)

Все комбинаторы принимают любой `CombinatorSource<T>` — `StdLazyPipeline`, любой контейнер или итератор `jsus-store`, нативный массив `T[]` или любой JS `Iterable<T>` — без жадной материализации. Большинство возвращают ленивый `ILazyPipeline`, а терминальные агрегаторы (`groupBy`, `indexBy`, `countBy`, `partition`) материализуют результат за один проход.

::: warning Общие мутабельные буферы и кортежи в zero-allocation комбинаторах
Чтобы поддерживать расход памяти на уровне `0 B/op`, ряд комбинаторов переиспользует одно мутабельное представление или кортеж между шагами:
* `slidingWindow(src, size)` возвращает один и тот же мутабельный экземпляр `IStdRingDeque<T>` на каждом шаге.
* `chunk(src, size)` возвращает один и тот же мутабельный батч `StdArray<T>` на каждом шаге.
* `pairwise(src)`, `zip(...sources)` и `zipLongest(sources, fill?)` переиспользуют один мутабельный кортеж между шагами.

Всегда извлекайте или копируйте значения (`.toArray()`, `[a, b] => [a, b]`) внутри текущей итерации, если их нужно сохранить.
:::

### Пример использования

```ts
import { StdArray } from 'jsus-store/array';
import {
  chunk,
  countBy,
  distinctBy,
  innerJoin,
  paginate,
  slidingWindow,
  zip,
} from 'jsus-store/combinators';

// 1. Скользящее среднее (0 B/op на обновление окна)
const movingAvgs = slidingWindow([10, 20, 30, 40, 50], 3)
  .map((win) => (win.unsafeAt(0) + win.unsafeAt(1) + win.unsafeAt(2)) / 3)
  .collect(StdArray).toArray(); // [20, 30]

// 2. Пагинация с произвольным доступом за O(1) (нумерация страниц с 1)
const page2 = paginate([10, 20, 30, 40, 50, 60], 2, 2);
console.log([...page2]); // [30, 40]

// 3. Дедупликация по ключу с опциональным ограничением памяти (FIFO-вытеснение)
const uniqueUsers = distinctBy(
  [{ id: 1, name: 'A' }, { id: 1, name: 'A2' }, { id: 2, name: 'B' }],
  (u) => u.id,
  1000, // опциональный лимит maxSize
);

// 4. Ленивое реляционное соединение «один-ко-многим» (hash join)
const orders = [{ id: 10, userId: 1 }, { id: 11, userId: 2 }];
const users = [{ id: 1, name: 'Alice' }];
const joined = innerJoin(
  orders,
  users,
  (o) => o.userId,
  (u) => u.id,
  (o, u) => `${u.name}:#${o.id}`,
);
console.log([...joined]); // ['Alice:#10']

// 5. Однопроходный терминальный счётчик частот
const counts = countBy(['ts', 'js', 'ts', 'rust'], (lang) => lang);
console.log(counts.get('ts')); // 2
```

### Каталог комбинаторов

| Категория | Функции | Поведение и права итераторов |
| :--- | :--- | :--- |
| **Адаптеры и пагинация** | `toLazyPipeline(src)`, `paginate(src, page, pageSize)` | Оборачивает любой источник в `ILazyPipeline` (`paginate` нумеруется с 1 и сохраняет `RandomAccess` / `Bidirectional`). |
| **Очистка данных** | `defined(src)`, `compact(src)` | Сужает типы, отфильтровывая `null \| undefined` (`defined`) или все ложные значения (`compact`). |
| **Окна и батчи** | `slidingWindow(src, size)`, `pairwise(src)`, `chunk(src, size)` | Выдаёт перекрывающиеся окна `IStdRingDeque`, пары `[prev, curr]` или батчи `StdArray` фиксированного размера. |
| **Дедупликация** | `distinct(src, maxSize?)`, `distinctBy(src, keyFn, maxSize?)` | Сохраняет порядок первого появления через `StdSet`; `maxSize` ограничивает память через FIFO-вытеснение. |
| **Накопление и разворачивание** | `scan(src, reducer, seed?)`, `flatMap(src, mapper)` | Выдаёт промежуточные результаты свёртки (`scan`) или разворачивает вложенные потоки `CombinatorSource` (`flatMap`). |
| **Мультипотоки и соединения** | `zip(...srcs)`, `zipLongest(srcs, fill?)`, `chain(...srcs)`, `innerJoin(...)`, `leftJoin(...)` | Пошаговое объединение в кортежи (по кратчайшему или с заполнением до длиннейшего), склейка потоков и хэш-соединения 1:N. |
| **Управление потоком** | `takeWhile(src, pred)`, `dropWhile(src, pred)`, `tap(src, fn)` / `inspect(src, fn)` | Условная обрезка префикса и наблюдение с побочными эффектами (`tap` сохраняет уровень возможностей итератора). |
| **Терминальные агрегаторы** | `groupBy(src, keyFn)`, `indexBy(src, keyFn)`, `countBy(src, keyFn)`, `partition(src, pred)` | Однопроходная материализация в бакеты/индексы/счётчики `StdMap` или пару `[matched, unmatched]` из `StdArray`. |
---

## Бинарный поиск (`jsus-store/binary-search`)

Все функции бинарного поиска выполняются за $O(\log N)$ сравнений с расходом памяти `0 B/op` на любом источнике `BinarySearchSource<T>`:
* Нативные JS-массивы (`readonly T[]`) через прямой доступ по индексу.
* Контейнеры произвольного доступа (`StdArray<T>`, `StdRingDeque<T>`) через `.randomAccess()`.
* Любой самостоятельный `IRandomAccessIterator<T>` (например, `StringUtf16RandomAccessIterator`, `.reverseIter()` или итератор `StdLazyPipeline` без фильтрации — с автоматическим вызовом `.reset()` по завершении).

```ts
import { StdRingDeque } from 'jsus-store/ring-queue';
import {
  binarySearch,
  equalRange,
  lowerBound,
  partitionPoint,
  upperBound,
} from 'jsus-store/binary-search';

const deque = StdRingDeque.of(10, 20, 20, 20, 35, 50);

console.log(binarySearch(deque, 20)); // 1 (детерминированно возвращает первое вхождение)
console.log(lowerBound(deque, 20));   // 1 (первый индекс >= 20)
console.log(upperBound(deque, 20));   // 4 (первый индекс > 20)

// Переиспользуемый кортеж результата исключает аллокацию [lower, upper] на горячих путях
const range: [number, number] = [0, 0];
equalRange(deque, 20, undefined, range);
console.log(range); // [1, 4]
// Поиск первого индекса, где монотонный предикат переходит из true в false
console.log(partitionPoint(deque, (x) => x < 30)); // 4
```

### Справочник бинарного поиска

| Функция | Сложность | Описание |
| :--- | :--- | :--- |
| `lowerBound(src, target, cmp?)` | $O(\log N)$ | Первый логический индекс `i` в `[0, length]`, где `cmp(src[i], target) >= 0`. |
| `upperBound(src, target, cmp?)` | $O(\log N)$ | Первый логический индекс `i` в `[0, length]`, где `cmp(src[i], target) > 0`. |
| `binarySearch(src, target, cmp?)` | $O(\log N)$ | Логический индекс **первого** вхождения `target`, либо `-1`, если элемент не найден. |
| `equalRange(src, target, cmp?, out?)` | $O(\log N)$ | Полуинтервал `[lower, upper)` элементов, равных `target` (пишет в опциональный кортеж `out` за `0 B/op`). |
| `partitionPoint(src, predicate)` | $O(\log N)$ | Первый логический индекс, на котором монотонный предикат переходит из `true` в `false`. |

---

## Сортировки и порядковые статистики (`jsus-store/sorting`)

Алгоритмы сортировки, разбиения и выбора порядковых статистик на месте, мутирующие любую `MutableSequence<T>` (`T[]`, `StdArray<T>` или `StdRingDeque<T>`) напрямую — включая прямую адресацию по кольцевому буферу `StdRingDeque<T>` без предварительного вызова `.makeContiguous()`.

::: info Примечание об устойчивости
Все алгоритмы сортировки и разбиения в модуле `jsus-store/sorting` (`sort`, `partialSort`, `nthElement`, `partition`) на данный момент являются **неустойчивыми** (относительный порядок равных элементов не гарантируется). Устойчивые варианты сортировок запланированы для будущих релизов.
:::

```ts
import { StdArray } from 'jsus-store/array';
import { StdRingDeque } from 'jsus-store/ring-queue';
import {
  defaultComparator,
  nthElement,
  partialSort,
  partition,
  reverseComparator,
  sort,
} from 'jsus-store/sorting';

const ring = StdRingDeque.of(42, 7, 19, 3, 88, 15);

// 1. Introselect за O(N): ставит медианный элемент на индекс 2
nthElement(ring, 2);
console.log(ring.at(2)); // 15 (все элементы до индекса 2 <= 15; после >= 15)

// 2. Частичная сортировка Top-K за O(N log k): наименьшие 3 элемента отсортированы в [0, 3)
partialSort(ring, 3);
console.log(ring.slice(0, 3).collect(StdArray).toArray()); // [3, 7, 15]
// 3. Полная сортировка по убыванию на месте (Introsort без аллокаций на StdRingDeque)
sort(ring, reverseComparator);
console.log(ring.toArray()); // [2, 3, 4]
```

### Справочник сортировок и порядковых статистик

| Экспорт | Сложность | Описание |
| :--- | :--- | :--- |
| `sort(target, cmp?)` | $O(N \log N)$ | Делегирует `T[]` / `StdArray` нативному Timsort в V8; выполняет Introsort без аллокаций прямо поверх `StdRingDeque`. |
| `partialSort(target, k, cmp?)` | $O(N \log k)$ | Помещает наименьшие `k` элементов в отсортированном порядке в `[0, k)` (порядок в `[k, length)` не гарантируется). |
| `nthElement(target, nth, cmp?)` | $O(N)$ в ср. | Introselect: ставит `nth`-й элемент отсортированной последовательности в `target[nth]`, разделяя меньшие и большие элементы. |
| `partition(target, predicate)` | $O(N)$ | Переставляет элементы так, чтобы все подходящие под `predicate` шли раньше остальных; возвращает индекс границы. |
| `defaultComparator` / `reverseComparator` | $O(1)$ | Общие мономорфные компараторы `<` / `>`, защищающие от стандартной лексикографической сортировки чисел в JS. |
