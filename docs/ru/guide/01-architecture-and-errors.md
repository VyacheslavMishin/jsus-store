# 1. Архитектура, правила Zero-Allocation и ошибки

`jsus-store` — это стандартная библиотека без внешних зависимостей, созданная для работы в Node.js, Bun, Deno, современных браузерах и Edge/Web Workers. Каждый контейнер, пайплайн, асинхронный примитив и парсер спроектированы ради предсказуемой задержки, минимального давления на сборщик мусора (GC) и строгого tree-shaking.

---

## Ключевые инженерные принципы

### 1. Мономорфные классы V8 и хранение в плоских аренах
* **Детерминированные скрытые классы (Hidden Classes):** каждый класс инициализирует все свои поля в конструкторе в строго фиксированном порядке (явно присваивая `null` или `undefined`, а не добавляя свойства позже). Это предотвращает переходы скрытых классов в V8 и мегаморфные деоптимизации встроенных кэшей (IC).
* **Плоские арены на типизированных массивах:** графы, деревья, префиксные деревья и битовые наборы хранят индексы и метаданные в плоских пулах `Int32Array` / `Uint32Array` / `Uint16Array` (AoSoA/SoA), а не выделяют тысячи мелких объектов в куче.
* **Лимиты 31-битных знаковых SMI:** внутренние индексы и размеры ограничены значением `MAX_SMI = 0x3fffffff`, чтобы V8 хранил счётчики в неупакованных малых целых числах (Small Integers, SMI), не создавая обёртки `HeapNumber`.

### 2. Обход без аллокаций и общие мутабельные шаги

::: danger КРИТИЧЕСКОЕ ПРАВИЛО — Не сохраняйте ссылки на `IteratorStep` или `*View`
Чтобы достичь `0 B/op` при итерации и парсинге, встроенные итераторы переиспользуют **один мутабельный объект `IteratorStep<T>`** (`{ value, done }`) между вызовами, а zero-copy сканеры (`CsvScanner`, `QueryParser`) возвращают **общее мутабельное представление строки или записи**.

* **Никогда** не собирайте сырые объекты шагов или представления в массив (например, `[...csvScanner]` создаст массив из одинаковых ссылок на последнюю строку).
* **Всегда** извлекайте или материализуйте значения на текущем шаге цикла (`row.get(0)`, `row.toArray()`, `entry.key`, `parser.toRecord()`).
  :::

```ts
import { scanCsv } from 'jsus-store/parsing';

// ❌ НЕВЕРНО: каждый элемент в `bad` указывает на одно и то же мутированное представление строки
const bad = [...scanCsv('a,b\n1,2\n3,4')];

// ✅ ВЕРНО: извлекаем данные на каждой итерации
const rows: string[][] = [];
for (const row of scanCsv('a,b\n1,2\n3,4')) {
  rows.push(row.toArray());
}
```

### 3. Безопасное брендирование между контекстами (`0` байт на экземпляр)
Библиотеки, работающие между `vm`-контекстами, `iframe`, Web Workers или дублированными бандлами модулей, часто ломаются при проверках через `instanceof`. `jsus-store` один раз прикрепляет неперечислимый бренд `Symbol.for('jsus-store.<ClassName>')` к `prototype` каждого класса (`0` байт на экземпляр) и предоставляет безопасные тайпгарды вроде `isStdError(err)`.

### 4. Subpath-импорты и Tree-Shaking
Каждый публичный модуль представляет собой изолированную точку входа с флагом `"sideEffects": false` и аннотациями `/*#__PURE__*/`. Вы можете импортировать сущности как из корневого пакета `'jsus-store'`, так и напрямую из конкретного подмодуля для минимального размера бандла:

<!-- docs-test: skip -->
```ts
// Импорт из корня (удобно для приложений)
import { StdArray, StdError, isStdError } from 'jsus-store';

// Изолированные subpath-импорты (оптимально для библиотек и edge-бандлов)
import { IteratorKind } from 'jsus-store/core';
import { StdError, isStdError } from 'jsus-store/errors';
```

---

## Базовые контракты (`jsus-store/core`)

Модуль `jsus-store/core` определяет иерархию возможностей итераторов и базовые интерфейсы контейнеров, общие для всей библиотеки.

### Иерархия возможностей итераторов

В отличие от нативного `Iterator<T>` в JavaScript, который поддерживает только однопроходное движение вперёд, `jsus-store` выделяет три уровня возможностей (`IteratorKind`), чтобы ленивые пайплайны (`StdLazyPipeline`) могли выбирать самую быструю мономорфную стратегию исполнения в рантайме:

| Уровень возможностей | `IteratorKind` | Ключевые методы и свойства | Поддерживаемые операции |
| :--- | :--- | :--- | :--- |
| **Forward** (последовательный) | `IteratorKind.Forward` (`1`) | `next()`, `reset()`, `index`, `[Symbol.iterator]()` | Последовательный обход и полный сброс без переаллокации |
| **Bidirectional** (двунаправленный) | `IteratorKind.Bidirectional` (`2`) | Всё из Forward + `prev()` | Ленивое движение вперёд и назад (например, двусвязные списки, деревья) |
| **Random Access** (произвольный доступ) | `IteratorKind.RandomAccess` (`3`) | Всё из Bidirectional + `seek(index)`, `direction` (`1 \| -1`) | Переход по индексу за $O(1)$, отрицательные смещения с конца, срезы и реверс за $O(1)$ |

#### Использование `reset()` и `seek()` без создания новых итераторов

```ts
import { StdArray } from 'jsus-store/array';
import { IteratorKind } from 'jsus-store/core';

const arr = StdArray.from([10, 20, 30, 40, 50]);
const it = arr.randomAccess(); // IRandomAccessIterator<number>

console.log(it.kind === IteratorKind.RandomAccess); // true

// Мгновенный переход к предпоследнему элементу за O(1)
it.seek(-2);
console.log(it.next().value); // 40

// Перемотка в начало без создания нового объекта итератора
it.reset();
console.log(it.next().value); // 10
```

### Общие базовые типы и интерфейсы

| Экспорт | Вид | Описание |
| :--- | :--- | :--- |
| `IteratorKind` | `const enum` | Тег уровня возможностей в рантайме (`Forward = 1`, `Bidirectional = 2`, `RandomAccess = 3`). |
| `IteratorStep<T>` | `type` | Размеченное объединение `{ value: T; done: false } \| { value: undefined; done: true }`. Переиспользуется между шагами. |
| `IForwardIterator<T>` | `interface` | Базовый итерируемый итератор с полями `kind`, `index`, `next()` и `reset()`. |
| `IBidirectionalIterator<T>` | `interface` | Расширяет `IForwardIterator<T>` методом `prev()`. |
| `IRandomAccessIterator<T>` | `interface` | Расширяет `IBidirectionalIterator<T>` свойством `direction` (`1 \| -1`) и методом `seek(index)`. |
| `IteratorSource` | `type` | `IForwardIterator<unknown> \| (() => IForwardIterator<unknown>)`, принимаемый ленивыми пайплайнами. |
| `IExtendable<T>` | `interface` | Контракт пакетного наполнения (`extend(source: Iterable<T>): this \| void`). |
| `ICollectionNode<K, V>` | `interface` | Мономорфный двусвязный узел (`readonly key`, `value`, `next`, `prev`) для упорядоченных коллекций. |
| `Comparator<T>` | `type` | Трёхзначный компаратор `(a: T, b: T) => number` (`< 0`, если `a < b`; `> 0`, если `a > b`; `0`, если равны). |
| `PositiveSize<N>` | `type` | Проверка на этапе компиляции, отклоняющая `0`, отрицательные и дробные числа для API с фиксированной ёмкостью. |
---

## Стандартизированная обработка ошибок (`jsus-store/errors`)

Каждая ошибка времени выполнения, выбрасываемая `jsus-store` (в асинхронных примитивах, сетевых клиентах и парсерах), наследуется от `StdError<TCode, TContext>` — мономорфного базового класса ошибок с машиночитаемыми кодами, типизированными метаданными диагностики, обходом цепочек `.cause` без аллокаций и безопасной для циклов JSON-сериализацией.

### Зачем нужен `StdError`?
* **Фиксированный скрытый класс V8:** всегда инициализирует `name`, `code`, `context` и `cause` в строго одинаковом порядке, сохраняя обработку ошибок мономорфной.
* **Безопасный тайпгард между контекстами:** `isStdError(value, code?)` проверяет бренд `Symbol.for('jsus-store.StdError')` на прототипе вместо `instanceof`, поэтому корректно работает между `vm`-контекстами, `iframe`, Workers и дублированными бандлами.
* **Отключение захвата стека на горячем пути:** передайте `captureStack: false` при выбрасывании ожидаемых ошибок управления потоком в плотных циклах, чтобы избежать накладных расходов `Error.captureStackTrace`.
* **Готовность к структурированному логированию:** `toJSON()` извлекает неперечислимые поля `name`, `message`, `stack` и вложенные `cause` / `errors` / `suppressed` в простой объект, защищённый от циклических ссылок.

### Пример использования

```ts
import { StdError, isStdError } from 'jsus-store/errors';

type AppErrorCode = 'ERR_CONFIG_INVALID' | 'ERR_UPSTREAM';

function loadPort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0) {
    throw new StdError<AppErrorCode, { raw: string }>('Invalid port value', {
      code: 'ERR_CONFIG_INVALID',
      context: { raw },
    });
  }
  return port;
}

try {
  loadPort('abc');
} catch (err) {
  // 1. Идемпотентная нормализация любого выброшенного значения без пересоздания существующих StdError
  const normalized = StdError.from(err, { fallbackMessage: 'Startup failed' });

  // 2. Cross-realm тайпгард с опциональным сужением типа кода ошибки
  if (isStdError(normalized, 'ERR_CONFIG_INVALID')) {
    console.error(normalized.code, normalized.context); // 'ERR_CONFIG_INVALID', { raw: 'abc' }
  }

  // 3. Поиск кода ошибки во вложенных цепочках .cause без аллокаций в куче
  if (StdError.hasCode(normalized, 'ERR_TIMEOUT')) {
    // Обработка вложенного таймаута на любом уровне цепочки причин
  }

  // 4. Безопасная сериализация для структурированных логгеров (Pino, Winston, console)
  console.log(JSON.stringify(normalized));
}
```

### Справочник API `StdError`

| Элемент | Сигнатура / Тип | Описание |
| :--- | :--- | :--- |
| `new StdError(message, options?)` | `<TCode = 'ERR_UNKNOWN', TContext = undefined>(message: string, options?: IStdErrorOptions<TCode, TContext>)` | Создаёт мономорфный экземпляр `StdError` с опциональными `code`, `context`, `cause` и `captureStack` (по умолчанию `true`). |
| `StdError.from(error, options?)` | `(error: unknown, options?: IStdErrorFromOptions<TCode, TContext>) => StdError<TCode, TContext>` | Идемпотентно оборачивает любое значение в `StdError`. Возвращает существующий `StdError` без изменений, если не переданы `overrideCode` или обогащающий `context`. Также восстанавливает ошибки после `structuredClone` / `postMessage`. |
| `StdError.hasCode(error, code, deep?)` | `(error: unknown, code: string, deep?: boolean) => boolean` | Проверяет, имеет ли `error` (или любая вложенная `.cause`, когда `deep === true`, по умолчанию `true`) указанный `code`. Использует ограниченный SMI-счётчик глубины (`maxDepth = 16`) без аллокаций в куче. |
| `StdError.findCause(error, predicate)` | `<T>(error: unknown, predicate: (current: unknown) => current is T) => T \| undefined` | Проходит по `error` и цепочке `.cause` (`maxDepth = 16`, без аллокаций в куче), возвращая первую подходящую причину. |
| `err.toJSON()` | `() => ISerializedStdError<TCode, TContext>` | Формирует защищённый от циклов объект с полями `name`, `code`, `message`, `context`, `cause`, `stack`, а также `errors` / `suppressed`, если они присутствуют. |
| `isStdError(value, code?)` | `<TCode extends string = string>(value: unknown, code?: TCode) => value is StdError<TCode, unknown>` | Cross-realm тайпгард, проверяющий бренд прототипа и опционально сужающий тип `err.code`. |
