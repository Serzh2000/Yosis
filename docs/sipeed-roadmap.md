# Какие платы Sipeed можно добавить после Tang Nano

В студии уже есть [Tang Primer 20K Dock, 20K Lite и 25K Dock](tang-primer.md).
Для 25K в студии используется E8 (READY). Выход L6 в таблице ниже остался от
отдельной пробы инструментов. На Dock 60033 он занят USB, для мигания он не подходит.
Также доступны [первая Tang Nano](tang-nano.md), [Mega 138K Dock, Mega 138K Pro и Console 138K](tang-mega.md).
Профили 60K и 15K ждут поддержки инструментами.

## Что проверено

14 декабря 2026 года через локальные инструменты собран 26-разрядный счётчик.
Для каждого варианта указаны вход генератора и один выход. Результат «Готов» означает,
что Yosys выполнил синтез, nextpnr разместил и протрассировал схему с выполнением
заданной частоты, а gowin_pack записал файл `.fs`. Это отдельные эксперименты вне
интерфейса студии. Прошивку на физической плате, загрузчик, PLL, память, видеовыходы
и периферию эти опыты не проверяют.

| Плата и источник выводов                                                                                                                  | Кристалл для nextpnr     | База        | МГц | CLK → выход | Файл .fs         |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------- | --: | ----------- | ---------------- |
| [Primer 20K Dock](https://github.com/sipeed/TangPrimer-20K-example/blob/main/Litex/sipeed_tang_primer_20k/src/sipeed_tang_primer_20k.cst) | GW2A-LV18PG256C8/I7      | GW2A-18     |  27 | H11 → L14   | Готов            |
| [Primer 20K Lite](https://wiki.sipeed.com/hardware/en/tang/tang-primer-20k/primer-20k.html)                                               | GW2A-LV18PG256C8/I7      | GW2A-18     |  27 | H11 → N16   | Готов            |
| [Primer 25K](https://github.com/sipeed/TangPrimer-25K-example/blob/main/pmod_led/src/pmod_led.cst)                                        | GW5A-LV25MG121NC1/I0     | GW5A-25A    |  50 | E2 → L6     | Готов            |
| [Первая Tang Nano](https://github.com/sipeed/Tang-Nano-examples/blob/master/example_led/led_prj/src/led_prj.cst)                          | GW1N-LV1QN48C6/I5        | GW1N-1      |  24 | 35 → 16     | Готов            |
| [Mega 138K Dock](https://github.com/sipeed/TangMega-138K-example/blob/main/pmod_led/eda_proj/src/eda_proj.cst)                            | GW5AST-LV138PG484AC1/I0  | GW5AST-138C |  50 | V22 → P19   | Готов            |
| [Mega 138K Pro](https://github.com/sipeed/TangMega-138KPro-example/blob/main/key_led/src/key_led.cst)                                     | GW5AST-LV138FPG676AC1/I0 | GW5AST-138C |  50 | P16 → J14   | Готов            |
| [Tang Console 138K](https://github.com/YosysHQ/apicula/blob/master/examples/gw5a/tangconsole138k.cst)                                     | GW5AST-LV138PG484AC1/I0  | GW5AST-138C |  50 | V22 → W19   | Готов            |
| [Mega 60K Dock](https://github.com/sipeed/TangMega-60K-example/blob/main/pmod_led_neo/src/pmod_led.cst)                                   | GW5AT-LV60PG484AC1/I0    | GW5AT-60B   |  50 | V22 → P19   | Нет базы nextpnr |
| [Tang Console 60K](https://github.com/YosysHQ/apicula/blob/master/examples/gw5a/tangconsole60k.cst)                                       | GW5AT-LV60PG484AC1/I0    | GW5AT-60B   |  50 | V22 → V19   | Нет базы nextpnr |

Выводы в таблице относятся к корпусу ПЛИС. На Mega Dock сигнал P19 идёт на разъём
модуля PMOD. Для индикации на самой плате нужен отдельный пример с [WS2812 на J16](https://github.com/sipeed/TangMega-138K-example/blob/main/ws2812/eda_proj/src/ws2812.cst).
Вариант Pro использует другой корпус. У Console 60K и 138K разводка разная.

У Primer 20K вариант базы для этого корпуса взят из [рецепта Apicula](https://github.com/YosysHQ/apicula/blob/master/examples/Makefile#L398-L406).
Для Primer 25K проверены и серийный номер из [проекта Sipeed](https://github.com/sipeed/TangPrimer-25K-example/blob/main/UART/simple_uart/uart.gprj),
и инженерный образец `GW5A-LV25MG121NES` из [примеров Apicula](https://github.com/YosysHQ/apicula/blob/master/examples/gw5a/Makefile).
Перед выпуском нужно сверить маркировку и ревизию реальной платы.

Для двух 60K синтез проходит. В установленном [пакете YoWASP](https://pypi.org/project/yowasp-nextpnr-himbaechel-gowin/0.11.1.0.post826/)
отсутствует `chipdb-GW5AT-60B.bin`, хотя у Apicula собственная база для упаковки есть.
Проверку стоит повторить со сборкой nextpnr, включающей эту базу.
У [Primer 15K](https://wiki.sipeed.com/hardware/en/tang/tang-primer-15k/primer-15k.html)
указан GW5ART-15MG132P, а данные о кнопках и разъёмах ещё не заполнены. Локальной
базы для этой модели нет. Пробную сборку для неё не запускали.

## Что уже работает и что осталось

Для Primer хранится отдельный профиль каждой несущей платы. У каждого проекта
свой макет. В CST, подсказках и именах контактов лаборатории используются адреса
корпуса, например H11 или E8. Внутри планировщика позиция BGA кодируется индексом
с учётом пропущенных букв рядов. Профиль определяет частоту для Blink,
лаборатории и размещения. Сборки Blink проверены на 24, 27 и 50 МГц.

1. Проверить на оборудовании Blink, кнопку, внешний GPIO и UART на каждой ревизии.
   Для Dock V3714 и новее отдельно сверить схему после переназначения S4.
2. На физическом экземпляре [первой Tang Nano](https://wiki.sipeed.com/soft/Tang/en/Gowin/Tang_nano/examples/1_led.html)
   сверить расположение RGB и проверить полупериод Blink в 12 млн тактов при 24 МГц.
3. На физической Mega 138K проверить расположение выводов на каждой базе и измерить
   потребление памяти и время сборки больших проектов.
4. Для Mega 60K и Primer 15K проверить наличие подходящих баз nextpnr в следующих
   выпусках инструментов. До проверки на оборудовании оставить загрузку через
   внешний программатор.

## Как повторить эксперимент

Версии инструментов — `@yowasp/yosys 0.70.1258`,
`yowasp-nextpnr-himbaechel-gowin 0.11.1.0.post826`, `apycula 0.35`.
Для каждой строки использовался отдельный каталог. Содержимое `top.v` одинаково.

```verilog
module top(input wire clk, output wire led);
  reg [25:0] count = 0;
  always @(posedge clk) count <= count + 1;
  assign led = count[24];
endmodule
```

Пример `placement.cst` для Primer 20K Dock и команды для неё приведены ниже.
Для других строк нужно подставить выводы, part number, базу и частоту из таблицы.

```text
IO_LOC "clk" H11;
IO_PORT "clk" IO_TYPE=LVCMOS33;
IO_LOC "led" L14;
IO_PORT "led" IO_TYPE=LVCMOS33;
```

```text
read_verilog top.v; synth_gowin -top top -family gw2a -nowidelut; write_json flat.json
yowasp-nextpnr-himbaechel-gowin --device GW2A-LV18PG256C8/I7 --vopt family=GW2A-18 --vopt cst=placement.cst --json flat.json --write placement.json --report timing.json --freq 27
gowin_pack -d GW2A-18 -o design.fs placement.json
```

Первую строку выполняет Yosys. Для первой Nano использовалось семейство `gw1n`,
для GW5 — `gw5a` с дополнительными флагами синтеза `-nolutram -strict-gw5a-dffs`
и флагом упаковщика `--cpu_as_gpio`. Это параметры конкретного эксперимента.
