[← Drizmo](../README.md)　 /　 [Как установить APK](../docs/android.md)

# Сборка Android

Для установки готового редактора скачайте [Drizmo-Android.apk](https://github.com/1WTPT/Drizmo/releases/latest/download/Drizmo-Android.apk). Для разработки используйте ветку `android`.

```sh
git clone --branch android https://github.com/1WTPT/Drizmo.git
cd Drizmo
```

## Android Studio и Gradle

Откройте каталог `android` в Android Studio. Выберите JDK 17 или 21 и установите Android SDK Platform 36.1 и Build Tools 36.0.0. При работе из терминала укажите путь к SDK в `ANDROID_HOME` или в локальном файле `android/local.properties`. Минимальная версия системы на устройстве — Android 8.0, API 26. Целевая версия — API 36.

Из корня репозитория в Windows выполните команду

```powershell
.\android\gradlew.bat -p android assembleDebug lintDebug
```

В Linux и macOS выполните

```sh
./android/gradlew -p android assembleDebug lintDebug
```

Gradle Wrapper загружает Gradle 9.2.1 и проверяет его SHA-256. При первой сборке потребуется подключение к сети для инструментов сборки. Готовый редактор работает без интернета.

- Для локальной проверки установите `android/app/build/outputs/apk/debug/app-debug.apk` на эмулятор или тестовое устройство.
- Для проверки выпуска замените задания на `assembleRelease lintRelease`. Результат находится в `android/app/build/outputs/apk/release/app-release-unsigned.apk`.
- APK из GitHub Actions не подписан. Публичный APK подписывается отдельно. Ключ, пароли и файлы подписи храните за пределами исходников.

## Сборка без Gradle на Windows

При установленном JDK и Android SDK можно использовать PowerShell 5.1 или 7. Задайте `JAVA_HOME` и `ANDROID_HOME`, затем из корня репозитория запустите

```powershell
.\build-android.ps1
```

Сценарий объединяет ресурсы в `dist/Drizmo-mobile.html`, компилирует Java, выравнивает APK и подписывает тестовую сборку локальным отладочным ключом. Для получения неподписанного APK используйте параметр `-Unsigned`. Отладочные ключи разных компьютеров отличаются. До удаления установленной версии сохраните нужный черновик через меню проекта.

## Устройство редактора

| Файл | Назначение |
| --- | --- |
| [MainActivity.java](app/src/main/java/app/drizmo/editor/MainActivity.java) | Локальная страница в WebView, системная кнопка «Назад», выбор файлов и запись через Storage Access Framework. |
| [app/build.gradle](app/build.gradle) | Сборка офлайн-страницы из общих ресурсов и подключение её как `assets/index.html`. |
| [mobile.js](../src/mobile.js) и [mobile.css](../src/mobile.css) | Интерфейс телефона и планшета, настройки кистей, панели, экспорт и автосохранение. |
| [drawing.js](../src/drawing.js) | Жесты, ввод пером и пальцами, обработка непрерывного штриха участками. |
| [compositor.js](../src/compositor.js) | Обновление изменившихся областей, капли, буферы и отмена действий. |

## Проверка

Установите Node.js и Chrome. В PowerShell из корня репозитория выполните

```powershell
.\build.ps1 -Android
npm.cmd install --no-save --no-package-lock --ignore-scripts playwright-core@1.66.1
node tests/android.cjs
$env:TEST_BROWSER = 'chrome'
node tests/strokes.cjs --android
node tests/fill.cjs --android
```

[Тест жестов](../tests/android.cjs) проверяет масштабирование, отмену и повтор, ввод стилусом, касание ладонью, смену ориентации и отмену системного сохранения. [Тест штриха](../tests/strokes.cjs) проверяет стыки, непрозрачность, независимость от частоты событий и восстановление пикселей на устройстве с ограниченной памятью.

[Тест заливки](../tests/fill.cjs) проверяет одиночное касание, масштабирование двумя пальцами, допуск, смешивание цветов на границе, выбор слоёв и отмену без частичного изменения рисунка.

Перед выпуском на устройстве проверьте открытие проекта с ПК, непрерывную закраску, поворот экрана, сохранение PNG, JPG и `.drizmo`, восстановление черновика и обновление поверх предыдущего подписанного APK. Сверьте `versionName` и `versionCode` в Gradle и [сценарии сборки](../build-android.ps1).

[Лицензия Gradle Wrapper](gradle/wrapper/LICENSE)　·　[Уведомления](gradle/wrapper/NOTICE)　·　[Сведения о материалах](../assets/credits.txt)
