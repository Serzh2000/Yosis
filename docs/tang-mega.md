# Tang Mega и Console 138K

Выберите **Создать проект → Sipeed Tang Nano / Primer / Mega / Console** и модель платы.
Для всех трёх профилей задан генератор 50 МГц. Пример Blink переключает выходы каждые
25 миллионов тактов. У Mega Dock и Console один и тот же чип, поэтому при импорте Gowin
студия уточнит, какая несущая плата используется.

| Плата | Корпус | Такт | Кнопки по порядку в лаборатории | TX / RX схемы |
| --- | --- | --- | --- | --- |
| [Mega 138K Dock](https://wiki.sipeed.com/hardware/en/tang/tang-mega-138k/mega-138k.html) | PBGA484A | V22 | AA13, AB13, Y12 | U15 / V14 |
| [Mega 138K Pro](https://wiki.sipeed.com/hardware/en/tang/tang-mega-138k/mega-138k-pro.html) | FCPBGA676A | P16 | K16, F15, G15 | P15 / N16 |
| [Console 138K](https://wiki.sipeed.com/hardware/en/tang/tang-console/mega-console.html) | PBGA484A | V22 | AB13, Y12 | U15 / V14 |

Адреса относятся к корпусу ПЛИС. У нажатой кнопки уровень 0.
Кнопки лаборатории обозначены S1, S2 и далее по порядку таблицы.
В примере Sipeed для Pro они называются rst_n, key0 и key1.

## Как увидеть мигание

- **Mega 138K Dock.** Установите на PMOD0 модуль с восемью активными высоким уровнем
  каналами. В [примере Sipeed](https://github.com/sipeed/TangMega-138K-example/blob/main/pmod_led/eda_proj/src/eda_proj.cst)
  этим выходам соответствуют P19, R19, T21, U21, P16, R17, R18, T18.
  Для адресного светодиода на самой плате нужен отдельный [контроллер WS2812](https://github.com/sipeed/TangMega-138K-example/tree/main/ws2812).
- **Mega 138K Pro.** Используются шесть [встроенных светодиодов](https://github.com/sipeed/TangMega-138KPro-example/blob/main/key_led/src/key_led.cst)
  на J14, R26, L20, M25, N21, N23. Для включения подаётся [логический ноль](https://github.com/sipeed/TangMega-138KPro-example/blob/main/key_led/src/top.v).
- **Console 138K.** Подключите к PMOD1 светодиодный модуль с активным высоким уровнем.
  Пять выходов W19, F19, E22, W20, F20 соответствуют [примеру Apicula](https://github.com/YosysHQ/apicula/blob/master/examples/gw5a/tangconsole138k.cst).
  Обратите внимание на [расположение контактов PMOD](https://github.com/litex-hub/litex-boards/blob/master/litex_boards/extensions/sipeed.py).
  При другой разводке измените назначения в CST.

В 3D-лаборатории модули уже установлены. Размеры плат приблизительные. Для удобства
подключения разъёмы PMOD направлены вверх. Совмещённые выводы не дублируются.
USB, Ethernet, HDMI, DDR3 и SFP показаны без моделирования протоколов.

## Сборка и загрузка

1. Сверьте маркировку чипа. Для Dock и Console используется GW5AST-LV138PG484AC1/I0,
   для Pro — GW5AST-LV138FPG676AC1/I0. Проверьте корпус, назначения и уровни банков.
2. Нажмите «Синтезировать», затем во вкладке «Кристалл» выберите «Разместить и собрать».
   Для всех трёх плат используется база GW5AST-138C.
3. Скачайте файл `.fs` для выбранной платы. Запись выполняется отдельно через Gowin Programmer.
   У этих устройств совпадает идентификатор чипа. Он не подтверждает совместимость разводки.

Программные проверки охватывают шаблоны, симуляцию и сборку Blink. Испытания на физических
платах остаются отдельным этапом.
