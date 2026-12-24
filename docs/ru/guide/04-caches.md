# 4. Кэши с политиками вытеснения

`jsus-store` предоставляет шесть специализированных кэшей в памяти, спроектированных для вытеснения записей без аллокаций (`0 B/op`) в установившемся режиме. После заполнения кэша оболочки вытесненных узлов переиспользуются на месте через интрузивные пулы `freeList`, а не выделяются и собираются сборщиком мусора при каждом промахе.

---

## Какую политику вытеснения выбрать?

| Кэш | Подмодуль | Жертва вытеснения | Защита от сканирования | Лучший профиль нагрузки |
| :--- | :--- | :--- | :--- | :--- |
| **`LRUCache<K, V>`** | `jsus-store/cache` | Давно не запрашиваемый (`back`) | Нет | Универсальная временная локальность (сессии, разобранные конфиги, недавние запросы) |
| **`MRUCache<K, V>`** | `jsus-store/cache` | Самый свежий (`front`) | Да (циклическая) | Циклические последовательные проходы больше ёмкости кэша, где старые элементы понадобятся раньше всего |
| **`LFUCache<K, V>`** | `jsus-store/lfu-cache` | Наименьшая частота обращений + LRU | Частично | Сильно перекошенная популярность (ассеты CDN, горячие фича-флаги, статические метаданные) |
| **`SLRUCache<K, V>`** | `jsus-store/slru-cache` | LRU сегмента `probationary` | **Да** | Буферные пулы БД и смешанные нагрузки, где разовые сканы не должны вымывать горячий рабочий набор |
| **`TwoQCache<K, V>`** | `jsus-store/two-q-cache` | Старейший в `A1in` или LRU в `Am` | **Да (сильная)** | Коррелированные всплески обращений и тяжёлые сканы (помнит вытесненные ключи в призрачной очереди `A1out`) |
| **`TTLCache<K, V>`** | `jsus-store/ttl-cache` | Сначала истёкшие, затем `min(expiresAt)` | Н/П | Токены с ограниченным временем жизни, окна rate-limit, ответы DNS/API без накладных расходов `setTimeout` |

---

## Общие гарантии кэшей (`ICache` / `IBoundedCache`)

Все кэши разделяют единый жизненный цикл и архитектуру без лишних аллокаций:
* **Чтение без изменения порядка (`peek` vs `get`):** `get(key)` обновляет метаданные давности/частоты (или скользящий TTL), тогда как `peek(key)`, `has(key)`, `front`, `back` и все итераторы проверяют записи **без** изменения порядка вытеснения.
* **Рециклинг узлов при вытеснении:** при заполнении `set(newKey, newValue)` переиспользует оболочку вытесненного узла напрямую (`0 B/op`). Вызов `clear()` обнуляет ссылки на ключи и значения для безопасности GC, оставляя оболочки в пуле тёплыми; вызов `trim()` освобождает неиспользуемые оболочки из пула для сборщика мусора.
* **Изменение ёмкости в рантайме (`resize(newCapacity)`):** динамически уменьшает или увеличивает `capacity` на всех ограниченных кэшах (`LRU`, `MRU`, `LFU`, `SLRU`, `2Q`), немедленно вытесняя лишние записи по политике, если `newCapacity < size`.
* **Pull-контроль вытеснения (без колбэков):** для координации внешних реестров ресурсов без `onEvict` и реэнтерабельности внутри `set()` все ограниченные кэши (`IBoundedCache`) предоставляют `peekVictimKey()` (без мутации), `popVictimKey()` (удаляет и возвращает ключ следующей жертвы с возвратом оболочки в пул) и `setEvict(key, value)` (`set()` с переиспользованием узла на месте, возвращающий вытесненный резидентный ключ либо `undefined`). Перед сжатием с внешним освобождением ресурсов используйте явный цикл `while (cache.size > target) { release(cache.popVictimKey()!); } cache.resize(target);`.
* **Cross-realm type guards:** все шесть кэшей предоставляют статические брендированные проверки (`LRUCache.isLRUCache`, `MRUCache.isMRUCache`, `LFUCache.isLFUCache`, `SLRUCache.isSLRUCache`, `TwoQCache.isTwoQCache`, `TTLCache.isTTLCache`).

::: warning Общий мутабельный кортеж `[K, V]` в итераторах записей
Методы `bidirIter()`, `reverseIter()`, `iterator()` и `[Symbol.iterator]()` переиспользуют **один мутабельный кортеж `[K, V]`** между шагами. Используйте `keys()`, `values()`, `frontKey`, `backKey` или `.toArray()`, если нужно сохранять пары между итерациями.
:::

---

## `LRUCache<K, V>` и `MRUCache<K, V>` (`jsus-store/cache`)

Оба класса — `LRUCache` и `MRUCache` — сочетают нативный `Map` движка V8 с мономорфным двусвязным списком, ориентированным от `front` (**MRU**) к `back` (**LRU**):

* **`LRUCache`:** при переполнении вытесняет `back` (наиболее давно использованный элемент).
* **`MRUCache`:** при переполнении вытесняет `front` (самый свежий элемент), перезаписывая головной узел на месте без перепривязки указателей.

```ts
import { LRUCache, MRUCache } from 'jsus-store/cache';

// LRU: хранит 3 наиболее недавно запрошенных элемента
const lru = new LRUCache<string, number>(3, [
  ['a', 1],
  ['b', 2],
  ['c', 3],
]);

lru.get('a');      // продвигает 'a' в front (MRU): ['a', 'c', 'b']
lru.set('d', 4);   // кэш полон -> вытесняет 'b' (LRU) на месте
console.log(lru.has('b')); // false
console.log(lru.frontKey, lru.backKey); // 'd', 'c'

// MRU: при переполнении вытесняет последний затронутый элемент
const mru = new MRUCache<number, string>(2);
mru.set(1, 'one').set(2, 'two').set(3, 'three'); // вытесняет 2
console.log(mru.has(1), mru.has(2)); // true, false
```

---

## `LFUCache<K, V>` (`jsus-store/lfu-cache`)

Кэш наименее часто используемых элементов (LFU) со сложностью $O(1)$, построенный на нативном `Map` и **двухуровневом интрузивном двусвязном списке**: внешнем списке частотных бакетов (от `maxFrequency` в `front` до `minFrequency` в `back`) и внутренних списках узлов от MRU к LRU внутри каждого бакета.

* Каждое попадание `get()` или обновление `set()` увеличивает частоту записи на `1` и перемещает её в MRU-голову следующего частотного бакета за $O(1)$.
* Новые ключи добавляются с частотой `1`. При переполнении `set()` вытесняет `back` (наименее свежую запись в `minFrequency`) и переиспользует оболочки узла и бакета из парных пулов `freeList`.

```ts
import { LFUCache } from 'jsus-store/lfu-cache';

const lfu = new LFUCache<string, string>(2);
lfu.set('config', 'v1').set('theme', 'dark');

// Обращаемся к 'config' дважды -> частота становится равна 3
lfu.get('config');
lfu.get('config');

console.log(lfu.peekFrequency('config')); // 3 (без изменения метаданных)
console.log(lfu.minFrequency, lfu.maxFrequency); // 1, 3

// Вставка 'user' вытесняет 'theme' (частота 1), сохраняя 'config' (частота 3)
lfu.set('user', 'alice');
console.log(lfu.has('theme'), lfu.has('config')); // false, true
```
---

## `SLRUCache<K, V>` (`jsus-store/slru-cache`)

Устойчивый к сканированию сегментированный LRU-кэш (**Segmented LRU**) со сложностью $O(1)$, построенный на нативном `Map` и двух интрузивных двусвязных LRU-списках:
1. **Сегмент `probationary` (испытательный):** новые ключи попадают в его MRU-голову. Разовые последовательные проходы вытесняют записи строго внутри `probationary`, не затрагивая горячие ключи.
2. **Сегмент `protected` (защищённый, по умолчанию `protectedRatio: 0.8`, т. е. 80% от `capacity`):** любое попадание `get()` или обновление `set()` для записи из `probationary` повышает её в `protected`. Если `protected` уже заполнен до `protectedCapacity`, его LRU-хвост понижается обратно в MRU-голову `probationary`.

```ts
import { SLRUCache } from 'jsus-store/slru-cache';

const cache = new SLRUCache<string, number>(10, undefined, {
  protectedRatio: 0.8, // 8 слотов в protected, 2 слота в probationary
});

// Добавляем 'hot-key' и один раз запрашиваем его для перевода в защищённый сегмент
cache.set('hot-key', 42);
cache.get('hot-key');
console.log(cache.isProtected('hot-key')); // true

// Последовательное сканирование 20 холодных ключей крутится только в 2 испытательных слотах
for (let i = 0; i < 20; i++) {
  cache.set(`scan-${i}`, i);
}

console.log(cache.has('hot-key')); // true (пережил сканирование!)
```

---

## `TwoQCache<K, V>` (`jsus-store/two-q-cache`)

Устойчивый к сканированию и всплескам обращений кэш **Two-Queue (2Q)** со сложностью $O(1)$, построенный на нативном `Map` и трёх интрузивных двусвязных списках:
1. **`A1in` (входная FIFO-очередь, по умолчанию `inRatio: 0.25`):** новые ключи попадают в `A1in`. **Попадания внутри `A1in` не продвигают и не переставляют записи**, отфильтровывая коррелированные всплески обращений (например, когда страница читает одну запись 5 раз за 1 мс и больше никогда к ней не возвращается).
2. **`A1out` (нерезидентная FIFO-очередь призраков, по умолчанию `outRatio: 0.5`):** при переполнении `A1in` вытесненные ключи (с очищенными значениями) запоминаются в `A1out`. Призрачные записи не учитываются в `size` и невидимы для `has()`, `peek()`, `get()` и итераторов.
3. **`Am` (горячая LRU-очередь):** когда ключ, отслеживаемый в `A1out`, повторно вставляется через `set()`, 2Q распознаёт его как действительно востребованный и переводит напрямую в `Am`.

* **Семантика pull-API:** в отличие от `backKey`, методы `peekVictimKey()` и `popVictimKey()` следуют реальной политике вытеснения на промахе (хвост `A1in`, когда `inSize >= inCapacity` или `mainSize === 0`, иначе LRU-хвост `Am`). При вытеснении из `A1in` через `popVictimKey()` ключ переносится в `A1out` (если `outCapacity > 0`). `setEvict(key, value)` учитывает призрачные попадания в `A1out` и всегда возвращает вытесненный **резидентный** ключ (а не отброшенный призрак из `A1out`).

```ts
import { TwoQCache } from 'jsus-store/two-q-cache';

const twoQ = new TwoQCache<string, string>(4, undefined, {
  inRatio: 0.25, // 1 слот в A1in, 3 слота в Am
  outRatio: 0.5, // до 2 ключей-призраков в A1out
});

twoQ.set('k1', 'v1');
twoQ.get('k1'); // всплеск обращений в A1in: остаётся в A1in

twoQ.set('k2', 'v2'); // 'k1' вытесняется из A1in -> попадает в призрачную очередь A1out
console.log(twoQ.has('k1'));      // false (не в кэше)
console.log(twoQ.hasGhost('k1')); // true (отслеживается как призрак)

// Повторная вставка 'k1', пока он в A1out, переводит его сразу в горячую очередь Am
twoQ.set('k1', 'v1-reloaded');
console.log(twoQ.mainSize); // 1
```

---

## `TTLCache<K, V>` (`jsus-store/ttl-cache`)

**Безтаймерный** TTL-кэш на базе 4-арной min-кучи ($O(1)$ поиск и `peek`, $O(\log_4 N)$ обслуживание сроков жизни). Хранит метки истечения и TTL записей в неупакованных массивах `Float64Array` в паре с индексом `Map<K, number>`.

* **Ноль фоновых таймеров:** не создаёт дескрипторы `setTimeout` / `setInterval`, которые удерживали бы цикл событий или текли по памяти. Истёкшие записи (`now() >= expiresAt`) очищаются детерминированно: лениво при `get()`/`touch()`, ограниченно при `set()` и точно с головы кучи при `prune()`, `size`, `peekEarliest()` и `trim()`.
* **Индивидуальный и скользящий TTL:** поддерживает базовый `ttl`, индивидуальный `set(key, val, customTtl)`, бессрочные записи `Infinity`, скользящее продление при чтении (`updateAgeOnGet: true`) и подменяемые часы (`now: () => number`) для детерминированных тестов.
* **Политика переполнения по размеру:** при достижении `maxSize`, если все записи ещё живы, `set()` вытесняет запись с самым ранним временем истечения (`min(expiresAt)`).
* **Pull-контроль истечения (без колбэков):** для внешних реестров ресурсов `TTLCache` предоставляет `peekEarliestExpiresAt()` (`O(1)` сырая метка корня кучи **без** очистки), `popExpiredKey()` (удаляет и возвращает ключ корня только при `now() >= expiresAt`, `0 B/op`) и `popEarliestKey()` (безусловно удаляет и возвращает ключ корня, `0 B/op`).

```ts
import { TTLCache } from 'jsus-store/ttl-cache';

const tokens = new TTLCache<string, { userId: number }>({
  ttl: 60_000,          // базовый TTL 60 секунд
  maxSize: 10_000,      // жёсткий лимит живых записей
  updateAgeOnGet: true, // скользящее продление при чтении
});

tokens.set('sess_1', { userId: 7 });
tokens.set('sess_admin', { userId: 1 }, 5_000); // индивидуальный TTL 5 секунд

console.log(tokens.earliestKey());              // 'sess_admin'
console.log(tokens.remainingTtl('sess_admin')); // <= 5000

// Явное продление жизни без изменения сохранённого значения
tokens.touch('sess_admin', 30_000);

// Принудительная очистка всех истёкших записей
const removedCount = tokens.prune();
```

---

## Сводка специализированных методов кэшей

| Кэш | Специализированные методы инспекции и управления |
| :--- | :--- |
| **`LRUCache` / `MRUCache`** | `front`, `back`, `frontKey`, `frontValue`, `backKey`, `backValue`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `bidirIter()`, `reverseIter()`, `resize(cap)` |
| **`LFUCache`** | `minFrequency`, `maxFrequency`, `peekFrequency(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`SLRUCache`** | `protectedSize`, `probationarySize`, `protectedCapacity`, `protectedRatio`, `isProtected(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`TwoQCache`** | `inSize`, `mainSize`, `ghostSize`, `inCapacity`, `outCapacity`, `hasGhost(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`TTLCache`** | `set(k, v, ttl?)`, `touch(k, ttl?)`, `expiresAt(k)`, `remainingTtl(k)`, `peekEarliest()`, `earliestKey()`, `peekEarliestExpiresAt()`, `popExpiredKey()`, `popEarliestKey()`, `prune()`, `copyFrom(other)` |
