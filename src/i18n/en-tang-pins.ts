export const enTangPins: Record<string, string> = {
  'Для этой платы используйте назначения QSF.': 'Use QSF assignments for this board.',
  '// Назначения {board} по номерам выводов корпуса {package}.':
    '// {board} assignments by {package} package pin number.',
  'Кнопка {button} · нажата = {level}': 'Button {button} · pressed = {level}',
  'Корпус {package}': '{package} package',
  'Назначение портов на корпус {package}, вид сверху':
    'Port assignment on the {package} package, top view',
  'Вывод {pin} · {label}': 'Pin {pin} · {label}',
  'Такого вывода нет у {package}.': 'The {package} package has no such pin.',
  '{signal}: вывод {number} вне корпуса {package}.':
    '{signal} uses pin {number}, outside the {package} package.',
  'Проверьте стандарт IO_TYPE в .cst для вывода {pin}.':
    'Check the IO_TYPE in the .cst file for pin {pin}.',
  'Дифференциальные и другие стандарты редактируйте в тексте .cst. Для этого вывода предусмотрен {standard}.':
    'Edit differential and other standards in the .cst file. This pin uses {standard}.',
  'Для вывода {pin} на {board} нужен {expected}. В .cst указан {actual}.':
    'Pin {pin} on {board} needs {expected}. The .cst file specifies {actual}.',
  'Проверьте по схеме платы, выведен ли этот контакт на разъём и что к нему уже подключено.':
    'Check the board schematic for the header connection and any devices wired to this pin.',
  'Выбор режима JTAG. Низкий уровень включает интерфейс отладчика.':
    'JTAG mode selector. A low level enables the debugger interface.',
  'Готовность ПЛИС к загрузке конфигурации.': 'The FPGA is ready to load its configuration.',
  'Признак завершения загрузки конфигурации.': 'Indicates that configuration is complete.',
  'Вход данных при загрузке конфигурации по SPI.': 'Data input for SPI configuration.',
  'Разрешение работы интерфейса управления питанием SPMI.':
    'Enables the SPMI power management interface.',
  'Управление режимом сна через интерфейс питания SPMI.':
    'Sleep control via the SPMI power interface.',
  'Внешний низкочастотный такт интерфейса питания SPMI.':
    'External low-frequency clock for the SPMI power interface.',
  'Линия синхронизации обмена по шине SPMI.': 'SPMI bus clock line.',
  'Линия данных шины SPMI.': 'SPMI bus data line.',
  'Вход опорного такта PLL на {side} стороне кристалла, {polarity} вывод пары.':
    'PLL reference clock input on the {side} side of the chip, {polarity} pin of the pair.',
  'Специальная функция вывода. Подробности есть в документации кристалла.':
    'Special pin function. See the device documentation for details.',
  'Вывод питания, земли или служебный. К нему нельзя подключить сигнал схемы. Назначение указано в документации кристалла.':
    'Power, ground or service pin. It cannot carry a design signal. See the device documentation for its function.',
};
