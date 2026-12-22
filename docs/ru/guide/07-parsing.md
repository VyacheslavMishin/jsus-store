# 7. Однопроходные парсеры без RegExp

Модуль `jsus-store/parsing` предоставляет однопроходные курсорные сканеры, 256-байтные таблицы классификации символов без ветвлений, безопасные для разрывов чанков UTF-8 декодеры, форматные zero-copy парсеры (CSV, NDJSON, URL query-строки, построчные разделители) и типизированный на этапе компиляции линейный конструктор шаблонов (`createPatternParser`), полностью защищённый от Regular Expression Denial of Service (ReDoS).

---

## Низкоуровневые сканеры и таблицы поиска

### `CharScanner` и `ByteScanner`

* **`CharScanner`:** однопроходный курсор по строкам UTF-16 (`charCodeAt`).
* **`ByteScanner`:** однопроходный курсор по бинарным и UTF-8 буферам `Uint8Array` с zero-copy срезами `subarray(start, end)` и декодированием кодовых точек RFC 3629 (`nextUtf8CodePoint()`).

Оба сканера ведут SMI-счётчики `offset`, `line` и `column`, разбирают числа напрямую без выделения промежуточных подстрок (`readInt`, `readFloat`), поддерживают откат курсора без аллокаций через предварительно созданные снимки `IScannerMark` (`mark(out)` / `restore(mark)`) и могут перепривязываться к новым входным данным через `.reset(newSource)`.

### Таблицы без ветвлений `CharTable` и `CharClass`

Вместо символьных классов регулярных выражений (`/[a-zA-Z0-9_]/`) сканеры классифицируют ASCII/байтовые кодовые единицы (`0..255`) за одно обращение к 256-байтной таблице битовых масок `Uint8Array`:

* Встроенная таблица `ASCII_TABLE` / `ASCII_TABLE_BYTES` с битовыми масками `CharClass` (`Whitespace`, `Newline`, `Digit`, `HexDigit`, `Alpha`, `AlphaNum`, `Control`, `Printable`, `Custom`).
* Пользовательские таблицы, создаваемые через `createCharTable(rules, base?)` — например, расширение `ASCII_TABLE` флагом `CharClass.Custom` для символов идентификаторов (`_`, `-`, `$`).

### Пример использования

```ts
import {
  ASCII_TABLE,
  ByteScanner,
  CharClass,
  CharScanner,
  createCharTable,
  createTokenRange,
  scanDelimited,
  scanWhile,
} from 'jsus-store/parsing';

// 1. Пользовательская таблица поиска, расширяющая ASCII_TABLE символом '_' через CharClass.Custom
const IDENT_TABLE = createCharTable(
  [{ mask: CharClass.Custom, chars: '_' }],
  ASCII_TABLE,
);
const IDENT_MASK = CharClass.AlphaNum | CharClass.Custom;

// 2. Сканирование токенов без аллокаций с переиспользуемым диапазоном ITokenRange
const scanner = new CharScanner('user_id = 4096; tag = "admin"');
const range = createTokenRange();

scanWhile(scanner, IDENT_MASK, range, IDENT_TABLE);
console.log(scanner.slice(range.start, range.end)); // 'user_id'

scanner.skipWhitespace();
scanner.eat(61); // '='
scanner.skipWhitespace();
console.log(scanner.readInt()); // 4096 (разбирается напрямую без создания подстроки)

scanner.eat(59); // ';'
scanner.skipWhitespace();
scanner.eatString('tag');
scanner.skipWhitespace();
scanner.eat(61);
scanner.skipWhitespace();

// Сканирование строки в двойных кавычках с поддержкой экранирования '\\'
if (scanDelimited(scanner, 34, 34, range, 92)) {
  console.log(scanner.slice(range.start, range.end)); // 'admin'
}

// 3. Перепривязка того же экземпляра сканера к новой строке за 0 B/op
scanner.reset('next_id = 8192');
```

### Комбинаторы сканирования и UTF-8 хелперы

| Экспорт | Описание |
| :--- | :--- |
| `scanTag(scanner, literal, out?)` | Сопоставляет точный строковый литерал в позиции `offset`, записывая `[start, end)` в опциональный `out`. |
| `scanWhile(scanner, mask, out?, table?, min?)` | Потребляет подряд идущие единицы, соответствующие `mask`; автоматически откатывает курсор, если совпало меньше `min` единиц. |
| `scanUntil(scanner, stopCode, out?, consume?)` / `scanUntilClass(...)` | Сканирует до `stopCode` или `stopMask` без выделения подстрок. |
| `scanDelimited(scanner, open, close, out?, escape?)` / `scanBetween(...)` | Разбирает фрагменты в односимвольных или многосимвольных разделителях (например, `"..."` или `/* ... */`) с откатом при неудаче. |
| `scanSeparated(scanner, sepCode, itemFn, allowTrailing?)` | Разбирает элементы, разделённые `sepCode`, в цикле без выделения промежуточного массива. |
| `stepUtf8Decoder(state, byte)` / `isValidUtf8` / `decodeUtf8Slice` | Инкрементальный DFA-декодер UTF-8 (RFC 3629), безопасный на границах чанков (`Accept`, `Continue`, `Error`). |
---

## Zero-Copy форматные парсеры

Все форматные парсеры принимают на вход как `string` (UTF-16), так и `Uint8Array` (UTF-8), реализуют `IForwardIterator` (подключаясь напрямую к `StdLazyPipeline` и `jsus-store/combinators`), контролируют максимальную длину записи `maxRecordLength` и переиспользуют внутренние курсоры и представления между шагами.

::: warning Общие мутабельные представления в `CsvScanner` и `QueryParser`
* `CsvScanner` возвращает **одно мутабельное представление `ICsvRowView`**, опирающееся на внутренний `Int32Array` со спанами столбцов.
* `QueryParser` возвращает **одно мутабельное представление `IQueryEntryView`**, декодированные строки ключа и значения которого материализуются лениво при обращении к свойствам.

Никогда не собирайте сырые представления в массив (`[...scanCsv(...)]`); извлекайте значения (`row.get(0)`, `row.getInt(1)`, `row.toArray()`, `entry.key`, `parser.toRecord()`) внутри тела цикла.
:::

### 1. `LineSplitter` (`splitLines`) и `NdjsonParser` (`parseNdjson`)

* **`LineSplitter`:** поддерживает переводы строк `\n`, `\r\n` и `\r` как в режиме итератора `IForwardIterator<string>`, так и в потоковом чанковом режиме (`feed(chunk, onLine)` / `flush(onLine)`), корректно склеивая разорванные на границе чанков последовательности `\r\n`, суррогатные пары UTF-16 и многобайтовые символы UTF-8.
* **`NdjsonParser<T>`:** однопроходный итератор NDJSON / JSONL, который нарезает и парсит по одной JSON-записи за шаг `next()` без создания промежуточного массива строк, оборачивая синтаксические ошибки в `ParseError` с точными номером строки, столбца, смещением и фрагментом кода.

```ts
import { LineSplitter, parseNdjson } from 'jsus-store/parsing';

// 1. Потоковый построчный разделитель, безопасный на границах чанков
const splitter = new LineSplitter({ skipEmpty: true });
const lines: string[] = [];
splitter.feed('first\r', (line) => lines.push(line));
splitter.feed('\nsecond\nthird', (line) => lines.push(line));
splitter.flush((line) => lines.push(line));
console.log(lines); // ['first', 'second', 'third']

// 2. Однопроходный итератор NDJSON (работает со string или Uint8Array)
const ndjson = '{"id":1,"ok":true}\n{"id":2,"ok":false}\n';
for (const record of parseNdjson<{ id: number; ok: boolean }>(ndjson)) {
  if (record.ok) {
    console.log(record.id); // 1
  }
}
```

### 2. `CsvScanner` (`scanCsv`)

Однопроходный сканер CSV/TSV по стандарту RFC 4180 с поддержкой многострочных полей в кавычках, экранирования кавычек `""`, произвольных разделителей (`delimiter: '\t'`), заголовков `hasHeader: true`, UTF-8 BOM и ленивых типизированных геттеров полей (`get`, `getInt`, `getFloat`, `equals`), позволяющих не выделять строки для неиспользуемых столбцов:

```ts
import { scanCsv } from 'jsus-store/parsing';

const csv = 'id,score,role\n101,98.5,"lead, ops"\n102,87.0,dev\n';
const scanner = scanCsv(csv, { hasHeader: true });

for (const row of scanner) {
  // Сравнение строки в столбце 2 без аллокаций до создания каких-либо строк
  if (row.equals(2, 'lead, ops')) {
    console.log(row.getInt(0), row.getFloat(1)); // 101, 98.5
  }
}
console.log(scanner.headers); // ['id', 'score', 'role']
```

### 3. `QueryParser` (`parseQuery`)

Однопроходный сканер URL query-строк и `application/x-www-form-urlencoded` с мгновенной валидацией `%XX`, настраиваемым декодированием `+` в пробел (`plusAsSpace`), остановкой на фрагменте `#` (`stopAtHash`), лимитом параметров (`maxParams`) и zero-allocation хелперами сравнения и разбора чисел/булевых значений (`keyEquals`, `valueEquals`, `valueInt`, `valueFloat`, `valueBool`):

```ts
import { parseQuery } from 'jsus-store/parsing';

const parser = parseQuery('page=2&limit=50&debug=true&tag=ts&tag=perf');

for (const param of parser) {
  if (param.keyEquals('limit')) {
    console.log(param.valueInt()); // 50 (0 аллокаций строк)
  } else if (param.keyEquals('debug')) {
    console.log(param.valueBool()); // true (0 аллокаций строк)
  }
}

// Или материализация всех оставшихся пар в объект Record<string, string | string[]>
console.log(parseQuery('a=1&b=2&b=3').toRecord()); // { a: '1', b: ['2', '3'] }
```
---

## Типобезопасный линейный DSL (`createPatternParser`)

Функция `createPatternParser()` компилирует цепочку линейных шагов сканирования в экземпляр `IPatternParser<TResult>` с **нулевым экспоненциальным откатом (без ReDoS)**, полным выводом типов полей в TypeScript и поддержкой как `string`, так и `Uint8Array`.

* **Режим горячего цикла без аллокаций (`createResult()`):** один раз вызовите `const out = parser.createResult()`, чтобы создать мономорфный объект со всеми объявленными полями, инициализированными в `undefined`, и передавайте `out` в `parser.parse(line, out)` или `parser.tryParse(line, out)` на каждой итерации.
* **Типизированные опциональные подшаблоны (`.optional(...)`):** безопасно проверяет подшаблон; если он не совпал, курсор чисто откатывается назад, а все поля, объявленные внутри подшаблона, получают тип `T | undefined` в результирующем типе TypeScript.

### Пример использования

```ts
import { CharClass, createPatternParser, isParseError } from 'jsus-store/parsing';

// Компилируем один раз при старте; TypeScript выводит точную форму результирующего объекта
const logParser = createPatternParser()
  .literal('[')
  .captureOneOf('level', ['INFO', 'WARN', 'ERROR'] as const)
  .literal('] ')
  .captureInt('status')
  .skipWhitespace()
  .captureDelimited('path', '"', '"', { escape: '\\' })
  .optional((sub) =>
    sub
      .literal(' latency=')
      .captureFloat('latencyMs')
      .literal('ms'),
  )
  .end()
  .compile();

// Выделяем одну мономорфную оболочку результата и переиспользуем её на миллионах строк
const out = logParser.createResult();

const parsed = logParser.parse('[ERROR] 503 "/api/v1/orders" latency=142.5ms', out);
console.log(parsed.level);     // 'ERROR' (сужено до 'INFO' | 'WARN' | 'ERROR')
console.log(parsed.status);    // 503 (number)
console.log(parsed.path);      // '/api/v1/orders' (string)
console.log(parsed.latencyMs); // 142.5 (number | undefined)

// Вариант без исключений возвращает `null` при несовпадении
console.log(logParser.tryParse('malformed line', out)); // null
```

### Справочник шагов `IPatternBuilder`

| Метод шага | Тип поля | Описание |
| :--- | :--- | :--- |
| `literal(text)` / `oneOf(literals)` | — | Сопоставляет точный литерал или самый длинный подходящий литерал из списка без захвата. |
| `skipWhitespace(newlines?)` / `skipChars(mask, table?)` | — | Пропускает ноль или более подходящих символов/байтов без захвата. |
| `captureOneOf(key, literals)` | `TLiteral` | Сопоставляет и сохраняет один из переданных строковых литералов в поле `key`. |
| `captureWhile(key, mask, opts?)` | `string` | Захватывает подряд идущие единицы, соответствующие `mask` (`opts`: `{ table?, min?, max? }`). |
| `captureUntil(key, stop, opts?)` | `string` | Захватывает до кода/символа, битовой маски `CharClass` или таблицы остановки `ICharTable`. |
| `captureDelimited(key, open, close, opts?)` | `string` | Захватывает содержимое между разделителями `open` и `close` (`opts`: `{ escape? }`). |
| `captureInt(key, opts?)` / `captureFloat(key, opts?)` | `number` | Разбирает числовые литералы напрямую в `number` без создания промежуточных подстрок. |
| `captureBool(key)` / `captureRest(key)` | `boolean` / `string` | Разбирает `'true'`/`'1'`/`'false'`/`'0'` или захватывает весь остаток ввода до EOF. |
| `custom(key, (scanner) => T \| undefined)` | `T` | Выполняет пользовательский экстрактор без аллокаций (`undefined` означает неудачу сопоставления). |
| `optional((sub) => ...)` / `end()` / `compile()` | `PartialPatternFields<TSub>` | Оборачивает опциональный подшаблон с автооткатом курсора, проверяет EOF или компилирует парсер. |

---

## Структурированная диагностика (`ParseError`)

Каждый сканер и парсер в `jsus-store/parsing` выбрасывает `ParseError` (`code: 'ERR_PARSE'`, наследник `StdError`) с точными `offset`, `line`, `column`, `expected`, `actual` и отформатированным фрагментом исходного текста `snippet` с указателем (`^`):

<!-- docs-test: skip -->
```ts
try {
  logParser.parse('[INFO] abc "/health"');
} catch (err) {
  if (isParseError(err)) {
    console.error(`${err.message} at ${err.line}:${err.column}`);
    console.error(err.snippet);
  }
}
```
