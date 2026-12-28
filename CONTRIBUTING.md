[← Drizmo](README.md)　 /　 Разработка

# Сборка и разработка

Ветки [main](https://github.com/1WTPT/Drizmo/tree/main) и [android](https://github.com/1WTPT/Drizmo/tree/android) собираются отдельно. Исправления общего редактора проверяйте на обеих платформах с учётом различий в обработке касаний и управлении памятью.

## Сборка

### Android

В ветке `android` откройте каталог `android` в Android Studio. Для сборки из терминала понадобятся JDK 17 или 21, Android SDK Platform 36.1 и Build Tools 36.0.0. В корне репозитория выполните

```powershell
.\android\gradlew.bat -p android assembleDebug lintDebug
```

В Linux и macOS используйте `./android/gradlew -p android assembleDebug lintDebug`. Подробные команды и расположение APK есть в [инструкции для Android](https://github.com/1WTPT/Drizmo/blob/android/android/README.md).

### Windows и HTML

Скачайте архив исходников или клонируйте репозиторий. На Windows 10 или 11 x64 откройте в корне проекта Windows PowerShell 5.1 или PowerShell 7. Для сборки EXE нужен .NET Framework 4.8, для запуска — [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

```powershell
.\build.ps1
```

В `dist` появятся `Drizmo.exe` и `Drizmo.html`. При первом запуске сценарий получает Microsoft.Web.WebView2 версии `1.0.2903.40` с NuGet, сверяет SHA-256 и кеширует пакет в `desktop/.build`. Затем встроенный в .NET Framework компилятор C# собирает приложение. Visual Studio для сборки не требуется.

Если нужен только браузерный вариант, выполните `.\build.ps1 -WebOnly`. Сценарий объединит код, шрифты и изображения в один автономный HTML без загрузки SDK.

## Структура проекта

| Файл | За что отвечает |
| --- | --- |
| [src/template.html](src/template.html) и [style.css](src/style.css) | Разметка окна и адаптивные панели. |
| [src/brushes.js](src/brushes.js) | Форма следа, распыл, щетина и движение капель. |
| [src/trajectory.js](src/trajectory.js) | Сглаживание пути, выпрямление и привязка угла. |
| [src/compositor.js](src/compositor.js) | Сглаживание краёв, наложение на слой, анимация подтёков и отмена штриха. |
| [src/fill.js](src/fill.js) | Поиск связной области, допуск цвета, смешивание на границе и отмена заливки. |
| [src/drawing.js](src/drawing.js) | Ввод, жесты, масштаб и кривые Безье. |
| [src/app.js](src/app.js) | Состояние рисунка, настройки инструментов, слои и история действий. |
| [src/dialogs.js](src/dialogs.js) | Палитра, меню, горячие клавиши и экспорт. |
| [src/storage.js](src/storage.js) | Запись и чтение проектов, проверка данных и черновик IndexedDB. |
| [desktop/Drizmo.cs](desktop/Drizmo.cs) | Окно Windows, WebView2, системное сохранение и закрытие приложения. |
| [src/mobile.js](https://github.com/1WTPT/Drizmo/blob/android/src/mobile.js) и [mobile.css](https://github.com/1WTPT/Drizmo/blob/android/src/mobile.css) | Интерфейс телефона и планшета в ветке Android. |
| [android/app](https://github.com/1WTPT/Drizmo/tree/android/android/app) | Оболочка Android, ресурсы, WebView и системный диалог файлов. |

Формат проекта начинается с восьмибайтовой сигнатуры версии и четырёхбайтовой длины заголовка в порядке little-endian. Затем идут метаданные JSON в UTF-8 и изображения слоёв в PNG снизу вверх. Изменяя формат, проверьте загрузку старого проекта и реакцию на повреждённый файл.

## Проверка изменений

Для проверки интерфейса понадобятся Node.js и установленный Chrome. В корне выбранной ветки выполните

```powershell
.\build.ps1 -WebOnly
$env:TEST_BROWSER = 'chrome'
npm.cmd install --no-save --no-package-lock --ignore-scripts playwright-core@1.66.1
node tests/brushes.cjs
node tests/strokes.cjs
node tests/fill.cjs
node tests/editor.cjs
```

В ветке Android дополнительно проверьте мобильную сборку

```powershell
.\build.ps1 -Android
node tests/android.cjs
node tests/strokes.cjs --android
node tests/fill.cjs --android
```

[Тест непрерывного штриха](tests/strokes.cjs) проверяет стыки, ограничение объёма обработки при длинных мазках, расход памяти в истории и результат при разной частоте ввода.

[Тест заливки](tests/fill.cjs) проверяет границы, отмену, повторную заливку, частичную прозрачность, сохранение проекта и распознавание жестов. Результат поиска области сравнивается с независимым обходом соседних пикселей.

[Тест кистей](tests/brushes.cjs) проверяет плотность закраски, сглаживание и сохранность петель, линии толщиной 1 px, движение капель, панорамирование и недавние цвета.

[Тест редактора](tests/editor.cjs) рисует разными кистями, проверяет кривые, слои, историю, экспорт, загрузку, восстановление черновика и компактное окно. Скриншоты и файлы тестов попадают в `dist/tests`.

После изменений в оболочке Windows отдельно проверьте запуск EXE, отмену системного диалога сохранения и повторное открытие программы сразу после нового штриха.

## Обратная связь

В разделе **Issues** есть формы для ошибки и идеи. Если проблема связана с рисованием, укажите инструмент, размер холста и способ ввода. Изображение с примером поможет быстрее воспроизвести поведение. Перед публикацией скриншота проверьте, что на нём нет личных данных.

В pull request опишите, что изменилось для художника и как это проверить. Для правок интерфейса полезно приложить снимки до и после в одном размере окна.

## Выпуск

[Проверки на GitHub](.github/workflows/build.yml) выполняются при отправке изменений и в pull request. Ветка `main` сравнивает HTML под PowerShell 5.1 и 7, проверяет встроенные ресурсы, архитектуру Windows x64 и работу редактора в Chrome. Ветка `android` собирает debug и release APK, запускает Lint, сравнивает HTML из Gradle и PowerShell и проверяет жесты.

Тег `v*` из ветки Windows запускает публикацию EXE, автономного HTML и файла SHA-256. EXE выпускается без цифровой подписи. Для общего релиза дополнительно подпишите APK постоянным ключом Android вне репозитория, проверьте установку поверх предыдущей версии и приложите APK и архивы обеих веток. Обновите контрольные суммы и проверьте ссылки для скачивания.

## Материалы

- [Лицензия Gradle Wrapper](https://github.com/1WTPT/Drizmo/blob/android/android/gradle/wrapper/LICENSE) и [уведомления](https://github.com/1WTPT/Drizmo/blob/android/android/gradle/wrapper/NOTICE) в ветке Android.
- [Знак Drizmo в SVG](assets/Drizmo.svg), [значок Windows](assets/Drizmo.ico) и [изображение для предпросмотра ссылки](docs/social.png).
- [Шрифт Manrope, лицензия SIL OFL и сведения о демонстрационном рисунке](assets/credits.txt).
- [Лицензия SDK WebView2](desktop/WEBVIEW2-LICENSE.txt) и [сторонние компоненты](desktop/WEBVIEW2-NOTICE.txt).
